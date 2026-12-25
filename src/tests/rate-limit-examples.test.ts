import assert from "node:assert";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import {
  HTTPResult,
  type ParameterProvider,
  type RequestContext,
} from "@antelopejs/interface-api";

import {
  docsExample,
  loginGuard,
  tsdocExample,
} from "./helpers/documented-login";

const LOGIN_LIMIT = 5;
const PROXY_ADDRESS = "10.0.0.1";

function loginContext(
  address: string,
  tenant: string,
  forwardedFor?: string,
): RequestContext {
  const socket = new Socket();
  Object.defineProperty(socket, "remoteAddress", { value: address });
  const rawRequest = new IncomingMessage(socket);
  if (forwardedFor) rawRequest.headers["x-forwarded-for"] = forwardedFor;
  return {
    rawRequest,
    rawResponse: new ServerResponse(rawRequest),
    url: new URL("http://localhost/"),
    routeParameters: { tenant },
    response: new HTTPResult(),
  };
}

/** Whether the guard lets the request through. */
async function isAllowed(guard: ParameterProvider, context: RequestContext) {
  try {
    await guard(context);
    return true;
  } catch {
    return false;
  }
}

async function exhaust(guard: ParameterProvider, context: RequestContext) {
  for (let attempt = 0; attempt < LOGIN_LIMIT; attempt += 1) {
    assert.equal(await isAllowed(guard, context), true);
  }
  assert.equal(await isAllowed(guard, context), false);
}

describe("RateLimit documentation examples", () => {
  const examples: [string, () => string][] = [
    ["the RateLimit TSDoc", tsdocExample],
    ["Limit by a custom key", () => docsExample("Limit by a custom key")],
  ];
  for (const [title, example] of examples) {
    it(`${title}: a client over the limit leaves the tenant open to the others`, async () => {
      const guard = loginGuard(example());
      await exhaust(guard, loginContext("192.0.2.1", "acme"));

      assert.equal(
        await isAllowed(guard, loginContext("192.0.2.2", "acme")),
        true,
      );
      assert.equal(
        await isAllowed(guard, loginContext("192.0.2.1", "globex")),
        true,
      );
    });
  }

  it("Read the client address behind a proxy: only the entry the proxy added counts", async () => {
    const guard = loginGuard(
      docsExample("Read the client address behind a proxy"),
    );
    const from = (forwardedFor?: string) =>
      loginContext(PROXY_ADDRESS, "acme", forwardedFor);
    await exhaust(guard, from("192.0.2.1"));

    assert.equal(await isAllowed(guard, from("203.0.113.9, 192.0.2.1")), false);
    assert.equal(await isAllowed(guard, from("192.0.2.1, 192.0.2.2")), true);
    await exhaust(guard, from());
  });
});
