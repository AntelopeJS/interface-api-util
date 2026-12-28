import assert from "node:assert";
import { assert as assertCondition, assertValidation } from "..";
import { captureHTTPResult } from "./capture-http-result";

class RawPayload {
  constructor(
    readonly name: string,
    readonly active: boolean,
  ) {}
}

interface ValidatedPayload {
  name: string;
  active: boolean;
}

type ValidationErrorPayload = {
  code: string;
  detail: string;
};

type ValidationIssue = { path: string[]; message: string };

interface MalformedBody {
  readonly malformed: true;
}

type PayloadBody = RawPayload | MalformedBody;

const MALFORMED_BODY: MalformedBody = { malformed: true };

const BAD_REQUEST_CODE = 400;
const UNPROCESSABLE_ENTITY_CODE = 422;
const ASSERTION_ERROR_MESSAGE = "Missing payload";
const VALIDATION_ERROR_MESSAGE = "Invalid payload";
const VALIDATION_ERROR_CODE = "VALIDATION_ERROR";

function parsePayload(body: PayloadBody): ValidatedPayload {
  if (!(body instanceof RawPayload)) {
    throw new Error(VALIDATION_ERROR_MESSAGE);
  }

  return {
    name: body.name,
    active: body.active,
  };
}

function countBytes(body: Buffer): number {
  return body.length;
}

function mapValidationError(): ValidationErrorPayload {
  return {
    code: VALIDATION_ERROR_CODE,
    detail: VALIDATION_ERROR_MESSAGE,
  };
}

function mapIssueList(): ValidationIssue[] {
  return [{ path: ["name"], message: "bad" }];
}

function refuseSilently(): undefined {
  return undefined;
}

function throwBareObject(): never {
  throw Object.create(null);
}

function mapErrorMessage(error: Error): string {
  return String(error);
}

describe("API Util Interface", () => {
  describe("assert", () => {
    it("returns when the condition is truthy", () => {
      assert.doesNotThrow(() =>
        assertCondition(true, BAD_REQUEST_CODE, ASSERTION_ERROR_MESSAGE),
      );
    });

    it("throws HTTPResult when the condition is falsy", () => {
      const httpError = captureHTTPResult(() =>
        assertCondition(false, BAD_REQUEST_CODE, ASSERTION_ERROR_MESSAGE),
      );

      assert.equal(httpError.getStatus(), BAD_REQUEST_CODE);
      assert.equal(httpError.getBody(), ASSERTION_ERROR_MESSAGE);
    });
  });

  describe("assertValidation", () => {
    it("returns parsed payload when validation succeeds", () => {
      const input = new RawPayload("antelope", true);
      const payload = assertValidation(input, parsePayload);

      assert.notEqual(payload, input);
      assert.equal(payload.name, "antelope");
      assert.equal(payload.active, true);
    });

    it("hands the validator a body of the caller's own type", () => {
      const byteCount = assertValidation(Buffer.from("antelope"), countBytes);

      assert.equal(byteCount, "antelope".length);
    });

    it("throws HTTPResult with default code and serialized error message", () => {
      const httpError = captureHTTPResult(() =>
        assertValidation(MALFORMED_BODY, parsePayload),
      );

      assert.equal(httpError.getStatus(), BAD_REQUEST_CODE);
      assert.equal(httpError.getBody(), `Error: ${VALIDATION_ERROR_MESSAGE}`);
    });

    it("keeps the status and body of an HTTPResult the validator throws", () => {
      const httpError = captureHTTPResult(() =>
        assertValidation(
          MALFORMED_BODY,
          () => assertCondition(false, 404, "User not found"),
          mapValidationError,
        ),
      );

      assert.equal(httpError.getStatus(), 404);
      assert.equal(httpError.getBody(), "User not found");
    });

    for (const [path, errorFunc, body] of [
      ["without an error handler", undefined, "[object Object]"],
      ["with an error handler", mapErrorMessage, "Error: [object Object]"],
    ] as const) {
      it(`answers 400 to a thrown value that has no string form, ${path}`, () => {
        const httpError = captureHTTPResult(() =>
          assertValidation(MALFORMED_BODY, throwBareObject, errorFunc),
        );

        assert.equal(httpError.getStatus(), BAD_REQUEST_CODE);
        assert.equal(httpError.getBody(), body);
      });
    }

    it("applies custom error mapper and status code", () => {
      const httpError = captureHTTPResult(() =>
        assertValidation(
          MALFORMED_BODY,
          parsePayload,
          mapValidationError,
          UNPROCESSABLE_ENTITY_CODE,
        ),
      );

      assert.equal(httpError.getStatus(), UNPROCESSABLE_ENTITY_CODE);
      assert.equal(httpError.getBody(), JSON.stringify(mapValidationError()));
    });

    it("answers a JSON array from the error handler as JSON text", () => {
      const httpError = captureHTTPResult(() =>
        assertValidation(MALFORMED_BODY, parsePayload, mapIssueList),
      );

      assert.equal(httpError.getBody(), '[{"path":["name"],"message":"bad"}]');
      assert.equal(httpError.getContentType(), "application/json");
    });

    it("answers an empty text body when the error handler returns undefined", () => {
      const httpError = captureHTTPResult(() =>
        assertValidation(MALFORMED_BODY, parsePayload, refuseSilently),
      );

      assert.equal(httpError.getStatus(), BAD_REQUEST_CODE);
      assert.equal(httpError.getBody(), "");
      assert.equal(httpError.getContentType(), "text/plain");
    });
  });
});
