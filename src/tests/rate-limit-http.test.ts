import assert from "node:assert";
import { request } from "node:http";
import {
  Controller,
  HTTPResult,
  JSONBody,
  Post,
  type RequestContext,
  SetParameterProvider,
} from "@antelopejs/interface-api";
import type { DecoratorTarget } from "@antelopejs/interface-core/decorators";

import { RateLimit } from "../rate-limit";

const SERVER = "http://127.0.0.1:5010";
const BODY_LIMIT_BYTES = 16;
const OVERSIZED_BODY = JSON.stringify({ padding: "x".repeat(64) });
const PAYLOAD_TOO_LARGE = 413;
const TOO_MANY_REQUESTS = 429;
const UNAUTHORIZED = 401;

export class GuardedUpload extends Controller("/rate-limit-http") {
  @Post("upload")
  @RateLimit(1, 60_000)
  upload(@JSONBody(BODY_LIMIT_BYTES) body: unknown) {
    return new HTTPResult(200, JSON.stringify(body));
  }

  @Post("headers")
  @RateLimit(2, 60_000)
  headers() {
    return new HTTPResult(200, "ok");
  }
}

function checkKey({ rawRequest }: RequestContext) {
  if (rawRequest.headers["x-key"] !== "right") {
    throw new HTTPResult(UNAUTHORIZED, "Wrong key");
  }
  return "checked";
}

function CheckedKey(target: DecoratorTarget, key: PropertyKey, index: number) {
  SetParameterProvider(target, key, index, checkKey);
}

function LateCheckedKey(
  target: DecoratorTarget,
  key: PropertyKey,
  index: number,
) {
  SetParameterProvider(target, key, index, async (context) =>
    checkKey(context),
  );
}

export class GuardedKeys extends Controller("/rate-limit-keys") {
  @Post("throwing")
  @RateLimit(2, 60_000)
  throwing(@CheckedKey checked: string) {
    return new HTTPResult(200, checked);
  }

  @Post("rejecting")
  @RateLimit(2, 60_000)
  rejecting(@LateCheckedKey checked: string) {
    return new HTTPResult(200, checked);
  }
}

async function postKey(path: string, key: string): Promise<string> {
  const response = await fetch(`${SERVER}/rate-limit-keys/${path}`, {
    method: "POST",
    headers: { "x-key": key },
  });
  return `${response.status} ${await response.text()}`;
}

class LimitedParent extends Controller("/rate-limit-parent") {
  @Post("tighter")
  @RateLimit(1, 60_000)
  tighter(_checked?: string) {
    return new HTTPResult(200, "in");
  }

  @Post("redeclared")
  @RateLimit(2, 60_000)
  redeclared(@CheckedKey checked: string) {
    return new HTTPResult(200, checked);
  }

  @Post("added")
  @RateLimit(2, 60_000)
  added(_checked?: string) {
    return new HTTPResult(200, "in");
  }
}

export class LimitedChild extends Controller(
  "/rate-limit-child",
  LimitedParent,
) {
  @Post("tighter")
  @RateLimit(100, 60_000)
  tighter(_checked?: string) {
    return new HTTPResult(200, "in");
  }

  @Post("redeclared")
  redeclared(@CheckedKey checked: string) {
    return new HTTPResult(200, checked);
  }

  @Post("added")
  added(@CheckedKey checked: string) {
    return new HTTPResult(200, checked);
  }
}

async function statuses(path: string): Promise<number[]> {
  const answers = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(`${SERVER}${path}`, {
      method: "POST",
      headers: { "x-key": "right" },
    });
    answers.push(response.status);
  }
  return answers;
}

interface Answer {
  status: number;
  retryAfter: string | string[] | undefined;
}

function postOversized(path: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const outgoing = request(`${SERVER}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    outgoing.on("response", (response) => {
      response.resume();
      resolve({
        status: response.statusCode ?? 0,
        retryAfter: response.headers["retry-after"],
      });
    });
    outgoing.on("error", reject);
    outgoing.end(OVERSIZED_BODY);
  });
}

function collectUnhandledRejections() {
  const reasons: unknown[] = [];
  const onRejection: NodeJS.UnhandledRejectionListener = (reason) => {
    reasons.push(reason);
  };
  process.on("unhandledRejection", onRejection);
  return {
    reasons,
    stop: () => process.off("unhandledRejection", onRejection),
  };
}

describe("RateLimit over HTTP", () => {
  it("gives an overriding route the limit it declares, not its parent's", async () => {
    assert.deepEqual(
      await statuses("/rate-limit-child/tighter"),
      [200, 200, 200],
    );
  });

  for (const path of ["redeclared", "added"]) {
    it(`keeps the parent's limit on an override with a ${path} parameter`, async () => {
      assert.deepEqual(
        await statuses(`/rate-limit-child/${path}`),
        [200, 200, 429],
      );
    });
  }

  for (const path of ["throwing", "rejecting"]) {
    it(`counts the requests that a ${path} parameter refuses`, async () => {
      const answers = [];
      for (const key of ["right", "wrong", "wrong", "right"]) {
        answers.push(await postKey(path, key));
      }

      assert.deepEqual(answers, [
        "200 checked",
        "401 Wrong key",
        "429 Too many requests",
        "429 Too many requests",
      ]);
    });
  }

  it("emits rate-limit headers on a successful HTTP response", async () => {
    const first = await fetch(`${SERVER}/rate-limit-http/headers`, {
      method: "POST",
    });
    const second = await fetch(`${SERVER}/rate-limit-http/headers`, {
      method: "POST",
    });

    assert.equal(first.status, 200);
    assert.equal(first.headers.get("x-ratelimit-limit"), "2");
    assert.equal(first.headers.get("x-ratelimit-remaining"), "1");
    assert.ok(Number(first.headers.get("x-ratelimit-reset")) > 0);
    assert.equal(second.status, 200);
    assert.equal(second.headers.get("x-ratelimit-remaining"), "0");
  });

  it("answers 429 without leaving the failed body read unhandled", async () => {
    const rejections = collectUnhandledRejections();
    try {
      const path = "/rate-limit-http/upload";
      const first = await postOversized(path);
      const limited = await postOversized(path);
      const afterLimit = await postOversized(path);

      assert.equal(first.status, PAYLOAD_TOO_LARGE);
      assert.equal(limited.status, TOO_MANY_REQUESTS);
      assert.ok(Number(limited.retryAfter) > 0);
      assert.equal(afterLimit.status, TOO_MANY_REQUESTS);
      assert.deepEqual(rejections.reasons, []);
    } finally {
      rejections.stop();
    }
  });
});
