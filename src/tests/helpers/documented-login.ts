import assert from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { GetMetadata } from "@antelopejs/interface-core";
import * as api from "@antelopejs/interface-api";
import {
  type ControllerClass,
  ControllerMeta,
  type ParameterProvider,
} from "@antelopejs/interface-api";

import * as apiUtil from "../../index";

const ROOT = path.join(__dirname, "../../..");
const MODULES = {
  "@antelopejs/interface-api": api,
  "@antelopejs/interface-api-util": apiUtil,
};
const IMPORTS = `
import { RateLimit } from "@antelopejs/interface-api-util";
import { Controller, HTTPResult, Post } from "@antelopejs/interface-api";
`;

/** The code of the docs' example under `heading`. */
export function docsExample(heading: string): string {
  const docs = readFileSync(path.join(ROOT, "docs/1.introduction.md"), "utf8");
  const section = docs.split(`\n### ${heading}\n`)[1] ?? "";
  const [, code] = /```ts docs-check\n([\s\S]*?)```/.exec(section) ?? [];
  assert.ok(code, `No example under "${heading}"`);
  return code;
}

/** The login route of the `RateLimit` TSDoc, in a controller. */
export function tsdocExample(): string {
  const source = readFileSync(path.join(ROOT, "src/rate-limit.ts"), "utf8");
  const [route] =
    / \* @Post\("[^"]*login"\)[\s\S]*?\n \* \}\n/.exec(source) ?? [];
  assert.ok(route, "No login route in the RateLimit documentation");
  const body = route.replaceAll(/^ \* ?/gm, "");
  return `${IMPORTS}class Example extends Controller("tsdoc") {\n${body}}`;
}

/** Runs an example as a user would and returns the guard of its login route. */
export function loginGuard(example: string): ParameterProvider {
  const [, name] = /class (\w+) extends/.exec(example) ?? [];
  const { outputText } = ts.transpileModule(`${example}\nregister(${name});`, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      experimentalDecorators: true,
    },
  });
  const controllers: ControllerClass[] = [];
  compileFunction(outputText, ["exports", "require", "register"])(
    {},
    (id: keyof typeof MODULES) => MODULES[id],
    (controller: ControllerClass) => controllers.push(controller),
  );
  const [controller] = controllers;
  const params = GetMetadata(controller, ControllerMeta).computed_params;
  const provider = Object.values(params.login ?? {})[0]?.provider;
  assert.ok(provider, "The example has no rate-limited login route");
  return provider;
}
