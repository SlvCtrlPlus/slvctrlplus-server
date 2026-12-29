export const hasProperty = <K extends string>(obj: unknown, property: K): obj is Record<K, unknown> => {
    return typeof obj === 'object' && obj !== null && property in obj;
};

/** Merges objects recursively; scalars and arrays are replaced by the ones of `source`. Changes neither of them. */
export const deepMerge = (target: unknown, source: unknown): unknown => {
    if (
        typeof target !== 'object' || target === null || Array.isArray(target)
        || typeof source !== 'object' || source === null || Array.isArray(source)
    ) {
        return source;
    }

    const result: Record<string, unknown> = { ...target };

    for (const [key, sourceVal] of Object.entries(source)) {
        if (sourceVal !== undefined) {
            // defined, not assigned: assigning `__proto__` would change the prototype instead of adding the key
            Object.defineProperty(result, key, {
                value: deepMerge(result[key], sourceVal),
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }
    }

    return result;
};
