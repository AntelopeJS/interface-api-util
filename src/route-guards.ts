import { ControllerMeta, type RequestContext } from "@antelopejs/interface-api";

/** A check that runs before the parameters of a handler, and throws to refuse the request. */
export type RouteGuard = (context: RequestContext) => void;

type GuardTable = Map<PropertyKey, RouteGuard[]>;
type HookedName = "getParameterArray" | "inherit";
type ParameterList = ReturnType<ControllerMeta["getParameterArray"]>;

const ownGuards = new WeakMap<ControllerMeta, GuardTable>();
const inheritedGuards = new WeakMap<ControllerMeta, GuardTable>();
const routedKeys = new WeakMap<ControllerMeta, Set<PropertyKey>>();

function isMethodOf<Name extends HookedName>(
  value: unknown,
  name: Name,
): value is ControllerMeta[Name] {
  return (
    typeof value === "function" && Object.hasOwn(ControllerMeta.prototype, name)
  );
}

function readMethod<Name extends HookedName>(name: Name): ControllerMeta[Name] {
  const method: unknown = Object.getOwnPropertyDescriptor(
    ControllerMeta.prototype,
    name,
  )?.value;
  if (!isMethodOf(method, name)) {
    throw new Error(`ControllerMeta has no ${name} method`);
  }
  return method;
}

/** A controller's own guards on a handler replace the ones it inherits. */
function guardsOf(meta: ControllerMeta): GuardTable {
  return new Map([
    ...(inheritedGuards.get(meta) ?? []),
    ...(ownGuards.get(meta) ?? []),
  ]);
}

function guardFirst(
  parameters: ParameterList,
  guards: RouteGuard[],
): ParameterList {
  const [first, ...others] = parameters;
  const provider = first?.provider;
  const guarded = {
    ...first,
    modifiers: first?.modifiers ?? [],
    provider(this: unknown, context: RequestContext) {
      for (const guard of guards) {
        guard(context);
      }
      return provider?.call(this, context);
    },
  };
  return [guarded, ...others];
}

/**
 * Every route decorator reads the parameters of its method through
 * `getParameterArray`. The guards join the list there, so no parameter that a
 * child controller declares can replace them, and the keys asked for are the
 * routed methods, whatever another decorator wraps them in.
 */
const readParameters = readMethod("getParameterArray");
const inheritMetadata = readMethod("inherit");

ControllerMeta.prototype.getParameterArray = function (key) {
  routedKeys.set(this, (routedKeys.get(this) ?? new Set()).add(key));
  const parameters = readParameters.call(this, key);
  const guards = guardsOf(this).get(key);
  return guards ? guardFirst(parameters, guards) : parameters;
};

ControllerMeta.prototype.inherit = function (parent) {
  inheritMetadata.call(this, parent);
  inheritedGuards.set(this, guardsOf(parent));
};

/** Guard the routes that a handler of this controller registers from now on. */
export function declareGuard(
  meta: ControllerMeta,
  key: PropertyKey,
  guard: RouteGuard,
): void {
  const table: GuardTable = ownGuards.get(meta) ?? new Map();
  table.set(key, [...(table.get(key) ?? []), guard]);
  ownGuards.set(meta, table);
}

/** Whether a route decorator has already registered this handler. */
export function isRouted(meta: ControllerMeta, key: PropertyKey): boolean {
  return routedKeys.get(meta)?.has(key) ?? false;
}
