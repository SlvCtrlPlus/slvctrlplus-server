import { TypeGuard } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import type { DeviceAttributes } from '../logic/deviceLogic.js';

/** What's wrong with an attribute value. `path` is its JSON pointer, e.g. `/powerChannels/1`. */
export type AttributeError = { path: string, message: string };

/** JSON pointer of `key` in the object at `path`. Escaped like the ones of the validator, so they can be compared. */
export const pointerTo = (key: string, path = ''): string => `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;

/** JSON pointers of all values in `value`, objects are followed down to their values. */
const findValuePaths = (value: unknown, path = ''): string[] => {
    if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.keys(value).length === 0) {
        return [path];
    }

    return Object.entries(value).flatMap(([key, nestedValue]) => findValuePaths(nestedValue, pointerTo(key, path)));
};

/** JSON pointers of all values in `value` the schema marks `readOnly`. */
const findReadOnlyPaths = (schema: TSchema, value: unknown, path = ''): string[] => {
    if (schema.readOnly === true) {
        return [path];
    }

    if (!TypeGuard.IsObject(schema) || typeof value !== 'object' || value === null || Array.isArray(value)) {
        return [];
    }

    return Object.entries(value).flatMap(([key, nestedValue]) => {
        const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;

        return undefined === property || undefined === nestedValue ? [] : findReadOnlyPaths(property, nestedValue, pointerTo(key, path));
    });
};

/** An error for each of `values` clients can't write, as the schema marks it `readOnly`. */
export const readOnlyErrors = ({ schema, values }: DeviceAttributes): AttributeError[] =>
    findReadOnlyPaths(schema, values).map(path => ({ path, message: 'must not be written (read-only)' }));

/**
 * Only the errors affecting the values in `sent`: about one of them, a value in it or an object it's in. The others are about
 * values the device reported, which must not block an update.
 */
export const errorsAffecting = (sent: Record<string, unknown>, errors: AttributeError[]): AttributeError[] => {
    const sentPaths = findValuePaths(sent);

    return errors.filter(({ path }) => sentPaths.some(sentPath =>
        path === sentPath || path.startsWith(`${sentPath}/`) || sentPath.startsWith(`${path}/`)));
};
