/**
 * A stand-in for the CAF `cast` global, for importing modules that wire
 * themselves up against the receiver framework on load.
 *
 * Every property read returns another stub, every call or `new` returns a
 * fresh stub, and assignments are remembered, so arbitrary chains like
 * `cast.framework.ui.Controls.getInstance().assignButton(...)` just work.
 * Tests override the parts they care about by assigning to them.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CastStub = any;

/**
 * Create a new recursive stub.
 * @returns stub
 */
export function createCastStub(): CastStub {
    const props = new Map<PropertyKey, unknown>();

    // A class target, so the proxy has both [[Call]] and [[Construct]] for the
    // apply and construct traps.
    // eslint-disable-next-line @typescript-eslint/no-extraneous-class
    return new Proxy(class Stub {}, {
        apply: () => createCastStub(),
        construct: () => createCastStub(),
        get: (_target, prop): unknown => {
            // Don't look like a promise or a primitive to callers that probe.
            if (prop === 'then' || prop === Symbol.toPrimitive) {
                return undefined;
            }

            if (!props.has(prop)) {
                props.set(prop, createCastStub());
            }

            return props.get(prop);
        },
        set: (_target, prop, value): boolean => {
            props.set(prop, value);

            return true;
        }
    });
}
