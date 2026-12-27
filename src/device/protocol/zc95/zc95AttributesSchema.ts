import { Type } from '@sinclair/typebox';
import type { Static, TInteger, TObject, TUnsafe } from '@sinclair/typebox';
import { boolProperty, intProperty, listProperty, rangeProperty } from '../../attribute/attributeSchema.js';
import type { Choice } from '../../attribute/attributeSchema.js';
import type { MenuItem, MinMaxMenuItem, MultiChoiceMenuItem, PatternsMsgResponse } from './zc95MessageFactory.js';
import { Zc95DevicePowerChannelIndex } from './zc95MessageFactory.js';

type PatternDetail = PatternsMsgResponse['Patterns'][number];

const isMinMaxMenuItem = (menuItem: MenuItem): menuItem is MinMaxMenuItem => 'MIN_MAX' === menuItem.Type;
const isMultiChoiceMenuItem = (menuItem: MenuItem): menuItem is MultiChoiceMenuItem => 'MULTI_CHOICE' === menuItem.Type;

/** Builds the schema properties for pattern-specific menu items, keyed by bare menu-item id. */
const patternAttributeProperties = (menuItems: (MinMaxMenuItem | MultiChoiceMenuItem)[]): Record<string, TInteger> => {
    const properties: Record<string, TInteger> = {};

    for (const menuItem of menuItems) {
        if (isMinMaxMenuItem(menuItem)) {
            properties[String(menuItem.Id)] = rangeProperty(intProperty({
                label: menuItem.Title,
                group: menuItem.Group,
                uom: 'us' === menuItem.UoM ? 'µs' : menuItem.UoM,
                default: menuItem.Default,
            }), {
                min: menuItem.Min,
                max: menuItem.Max,
                incrementStep: menuItem.IncrementStep,
            });
        } else if (isMultiChoiceMenuItem(menuItem)) {
            const choices: Choice<TInteger>[] = menuItem.Choices.map((choice): Choice<TInteger> => ({ value: choice.Id, label: choice.Name }));

            properties[String(menuItem.Id)] = listProperty(intProperty({
                label: menuItem.Title,
                group: menuItem.Group,
                default: menuItem.Default,
            }), { choices });
        }
    }

    return properties;
};

/**
 * A plain boolean in every state, as a pattern can be started while stopped and the other way round.
 * Typed as the value of the state, so updates mixing `patternStarted: false` with started-only attributes don't compile.
 */
const patternStartedProperty = <T extends boolean>(): TUnsafe<T> => Type.Unsafe<T>(boolProperty({ label: 'Pattern Started' }));

/** A value per power channel, keyed like the `powerChannels` attribute. */
export type Zc95PowerChannels = Record<'1' | '2' | '3' | '4', number>;

/** The `activePattern` property, with the patterns of the device as choices. */
export const zc95ActivePatternSchema = (patterns: PatternDetail[]): TInteger => {
    const choices = patterns.map((pattern): Choice<TInteger> => ({ value: pattern.Id, label: pattern.Name }));

    return listProperty(intProperty({ label: 'Pattern', default: 0 }), { choices });
};

export type Zc95SchemaInput =
    | { activePattern: TInteger, patternStarted: false }
    | {
        activePattern: TInteger;
        patternStarted: true;
        patternMenuItems: (MinMaxMenuItem | MultiChoiceMenuItem)[];
        /** `undefined` until the device reported its power limits. */
        powerLimits: Zc95PowerChannels | undefined;
    };

const powerChannelsSchema = (powerLimits: Zc95PowerChannels): TObject<Record<Zc95DevicePowerChannelIndex, TInteger>> => {
    const { One, Two, Three, Four } = Zc95DevicePowerChannelIndex;

    return Type.Object({
        [One]: rangeProperty(intProperty({ label: 'Channel 1', default: 0 }), { min: 0, max: powerLimits[1], incrementStep: 1 }),
        [Two]: rangeProperty(intProperty({ label: 'Channel 2', default: 0 }), { min: 0, max: powerLimits[2], incrementStep: 1 }),
        [Three]: rangeProperty(intProperty({ label: 'Channel 3', default: 0 }), { min: 0, max: powerLimits[3], incrementStep: 1 }),
        [Four]: rangeProperty(intProperty({ label: 'Channel 4', default: 0 }), { min: 0, max: powerLimits[4], incrementStep: 1 }),
    }, { additionalProperties: false });
};

/**
 * Builds the JSON Schema of a zc95 device's attributes in the given state, one of:
 * - **stopped**: `{ activePattern, patternStarted: false }`
 * - **started**: `{ activePattern, patternStarted: true, patternAttributes }`, until the device reported its power limits
 * - **started with power**: `{ activePattern, patternStarted: true, patternAttributes, powerChannels }`
 *
 * The inferred return type is the union of these three object schemas.
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type, @typescript-eslint/explicit-module-boundary-types -- return type must be inferred so Static<ReturnType<...>> derives the union of all states
export const zc95AttributesSchema = (input: Zc95SchemaInput) => {
    if (!input.patternStarted) {
        return Type.Object({
            activePattern: input.activePattern,
            patternStarted: patternStartedProperty<false>(),
        }, { additionalProperties: false });
    }

    const startedProperties = {
        activePattern: input.activePattern,
        patternStarted: patternStartedProperty<true>(),
        patternAttributes: Type.Object(patternAttributeProperties(input.patternMenuItems), { additionalProperties: false }),
    };

    const { powerLimits } = input;

    if (powerLimits === undefined) {
        return Type.Object(startedProperties, { additionalProperties: false });
    }

    return Type.Object({ ...startedProperties, powerChannels: powerChannelsSchema(powerLimits) }, { additionalProperties: false });
};

export type Zc95AttributesSchema = ReturnType<typeof zc95AttributesSchema>;

/** Derived value type from the schema — the started states have `patternAttributes`. */
export type Zc95AttributeValues = Static<Zc95AttributesSchema>;

/** The schemas of a started pattern — with or without powerChannels. */
export type Zc95StartedAttributesSchema = Extract<Zc95AttributesSchema, { properties: { patternAttributes: unknown } }>;

/** `schema` of a started pattern, with power channels up to `powerLimits`. */
export const zc95AttributesSchemaWithPowerLimits = (
    schema: Zc95StartedAttributesSchema,
    powerLimits: Zc95PowerChannels,
): Zc95AttributesSchema => Type.Object({
    ...schema.properties,
    powerChannels: powerChannelsSchema(powerLimits),
}, { additionalProperties: false });

/** The started states — may or may not have powerChannels. */
export type Zc95StartedAttributes = Extract<Zc95AttributeValues, { patternAttributes: unknown }>;

/** Started with powerChannels present (after first PowerStatus message). */
export type Zc95StartedWithPowerAttributes = Extract<Zc95StartedAttributes, { powerChannels: Record<string, number> }>;
