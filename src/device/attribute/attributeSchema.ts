import { Type, TypeGuard } from '@sinclair/typebox';
import type { TInteger, TBoolean, TString, TNumber, TUnsafe, TOptionalWithFlag, TReadonlyWithFlag, TSchema, Static } from '@sinclair/typebox';
import type { DeviceAttributes } from '../logic/deviceLogic.js';
import type { AttributeError } from './attributesValidator.js';
import { pointerTo } from '../../util/jsonPointer.js';

type CommonAttributeOptions = {
    label: string;
    group?: number;
};

const commonKeywords = (options: CommonAttributeOptions): Record<string, unknown> => ({
    'x-label': options.label,
    ...(options.group !== undefined ? { 'x-group': options.group } : {}),
});

/** A plain, unbounded integer attribute. */
export const intProperty = (options: CommonAttributeOptions & {
    uom?: string;
    default?: number;
}): TInteger => Type.Integer({
    ...commonKeywords(options),
    ...(options.uom !== undefined ? { 'x-uom': options.uom } : {}),
    ...(options.default !== undefined ? { default: options.default } : {}),
});

/** A plain, unbounded float attribute. */
export const floatProperty = (options: CommonAttributeOptions & {
    uom?: string;
    default?: number;
}): TNumber => Type.Number({
    ...commonKeywords(options),
    ...(options.uom !== undefined ? { 'x-uom': options.uom } : {}),
    ...(options.default !== undefined ? { default: options.default } : {}),
});

export const boolProperty = (options: CommonAttributeOptions & {
    default?: boolean;
}): TBoolean => Type.Boolean({
    ...commonKeywords(options),
    ...(options.default !== undefined ? { default: options.default } : {}),
});

export const strProperty = (options: CommonAttributeOptions & {
    default?: string;
    pattern?: string;
}): TString => Type.String({
    ...commonKeywords(options),
    ...(options.default !== undefined ? { default: options.default } : {}),
    ...(options.pattern !== undefined ? { pattern: options.pattern } : {}),
});

/** Numeric schemas that support range constraints. */
export type NumberMemberSchema = TInteger | TNumber;

/** Schemas whose values can be enumerated in a choice list. */
type ListableMemberSchema = TInteger | TNumber | TString;

/** A labeled choice for a list property. Value type is inferred from the base schema. */
export type Choice<T extends ListableMemberSchema> = { value: Static<T>, label: string };

/**
 * Enhances a numeric property with min/max bounds and an increment step.
 * @example
 * rangeProperty(intProperty({ label: 'Level' }), { min: 0, max: 100, incrementStep: 1 })
 * rangeProperty(floatProperty({ label: 'Gain', uom: 'dB' }), { min: 0, max: 1, incrementStep: 0.1 })
 */
export const rangeProperty = <T extends NumberMemberSchema>(base: T, options: {
    min: number;
    max: number;
    incrementStep: number;
}): T => ({
    ...base,
    'minimum': options.min,
    'maximum': options.max,
    'x-increment-step': options.incrementStep,
});

/**
 * Enhances a property with a fixed set of labeled choices (rendered as JSON Schema `oneOf`).
 * Choices with the same value are listed once (with the first label), as `oneOf` rejects a value matching
 * more than one choice. Without choices, the property stays as it is, as `oneOf` must not be empty.
 * @example
 * listProperty(intProperty({ label: 'Mode' }), { choices: [{ value: 0, label: 'Off' }] })
 * listProperty(strProperty({ label: 'Color' }), { choices: [{ value: 'red', label: 'Red' }] })
 */
export const listProperty = <T extends ListableMemberSchema>(base: T, options: {
    choices: Choice<T>[];
}): T => {
    const choices = options.choices.filter((choice, index) => options.choices.findIndex(other => other.value === choice.value) === index);

    if (choices.length === 0) {
        return base;
    }

    return {
        ...base,
        oneOf: choices.map((choice): object => ({ 'const': choice.value, 'x-label': choice.label })),
    };
};

/**
 * Like `listProperty`, but for choices known at compile time: the attribute's type is the union of
 * the choice values (e.g. `EStim2bMode` instead of `number`). The emitted JSON Schema is identical.
 * Keep using `listProperty` for choices only known at runtime.
 * @example
 * choiceProperty(strProperty({ label: 'Trend' }), { choices: [{ value: 'up', label: 'Up' }, { value: 'down', label: 'Down' }] })
 */
export const choiceProperty = <T extends ListableMemberSchema, const V extends Static<T>>(base: T, options: {
    choices: readonly { value: V, label: string }[];
}): TUnsafe<V> => Type.Unsafe<V>(listProperty(base, { choices: [...options.choices] }));

/**
 * Marks a property as read-only: its value type becomes `readonly` (so it gets no
 * update handler) and `Device.updateDeviceData` rejects writes to it at runtime.
 * @example
 * readOnlyProperty(boolProperty({ label: 'Channels joined' }))
 */
export const readOnlyProperty = <T extends TSchema>(base: T): TReadonlyWithFlag<T, true> => {
    const property = Type.Readonly(base);
    property.readOnly = true;

    return property;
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
 * Marks a property as write-only: clients can write it, but devices don't store it, so it's optional
 * in the data. Attributes whose last written value is kept as state are read-write instead.
 * @example
 * writeOnlyProperty(boolProperty({ label: 'Reboot' }))
 */
export const writeOnlyProperty = <T extends TSchema>(base: T): TOptionalWithFlag<T, true> => {
    const property = Type.Optional(base, true);
    property.writeOnly = true;

    return property;
};
