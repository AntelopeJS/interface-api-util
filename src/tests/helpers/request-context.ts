import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { HTTPResult, type RequestContext } from "@antelopejs/interface-api";

export function fakeContext(
  remoteAddress?: string,
  routeParameters: Record<string, string> = {},
  forwardedFor?: string,
): RequestContext {
  const socket = new Socket();
  Object.defineProperty(socket, "remoteAddress", { value: remoteAddress });
  const rawRequest = new IncomingMessage(socket);
  if (forwardedFor) {
    rawRequest.headers["x-forwarded-for"] = forwardedFor;
  }
  return {
    rawRequest,
    rawResponse: new ServerResponse(rawRequest),
    url: new URL("http://localhost/"),
    routeParameters,
    response: new HTTPResult(),
  };
}
