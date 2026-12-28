/**
 * ============================================================
 * FILE: src/agent-core/stepContract.ts
 * PURPOSE:
 *   Shared pure-TypeScript step contract unifying static DAG validation
 *   (dagValidator.ts) and runtime step execution (loop.ts). Provides one
 *   recursive $step reference walker and one lightweight JSON Schema
 *   validator so static checks and runtime resolution never drift.
 *
 * RESPONSIBILITIES:
 *   - Define StepReference ({ $step, field? }) and plain-object guards.
 *   - Recursively walk nested objects and arrays to extract or resolve
 *     $step references using a single traversal implementation.
 *   - Validate step inputs against CapeWiseTool.inputSchema JSON Schema
 *     objects both statically (deferring $step nodes to runtime) and at
 *     runtime (strictly validating fully resolved inputs).
 *
 * ARCHITECTURE ROLE:
 *   Shared contract layer under src/agent-core/ imported by both
 *   planner/dagValidator.ts and loop.ts. Strictly pure TypeScript with
 *   zero framework or runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - StepReference
 *   - isPlainObject(value)
 *   - isStepReference(value)
 *   - extractStepReferences(input)
 *   - resolveStepInput(input, resolveRef)
 *   - validateInputAgainstSchema(input, schema, options?)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript standard library only).
 *
 * DATA FLOW:
 *   Input: Raw or resolved step.input values and CapeWiseTool.inputSchema.
 *   Output: Extracted StepReference[], recursively resolved input values,
 *     or structured schema validation error strings (null when valid).
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created shared step contract to eliminate static-to-runtime
 *     drift between dagValidator.ts and AgentEngine in loop.ts.
 *
 * AI AGENT NOTES:
 *   - Keep this module 100% framework-free (no Express, no Firebase, no I/O).
 *   - Both static validation and runtime resolution MUST traverse $step
 *     references through walkStepValue so nesting semantics stay identical.
 * ============================================================
 */

export interface StepReference {
  $step: string;
  field?: string;
}

export interface SchemaValidationOptions {
  /**
   * When true (static DAG validation), a $step reference object satisfies
   * property presence and defers type/constraint checks at that node until
   * runtime resolution. When false (pre-handler runtime validation), all
   * values must concretely satisfy the schema.
   */
  allowStepRefs?: boolean;
}

interface JsonSchemaNode {
  type?: string;
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  items?: JsonSchemaNode;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  enum?: unknown[];
  additionalProperties?: boolean;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isStepReference(value: unknown): value is StepReference {
  if (!isPlainObject(value) || !Object.prototype.hasOwnProperty.call(value, '$step')) {
    return false;
  }
  if (typeof value.$step !== 'string' || value.$step.trim().length === 0) {
    return false;
  }
  if (
    value.field !== undefined &&
    (typeof value.field !== 'string' || value.field.trim().length === 0)
  ) {
    return false;
  }
  return true;
}

function assertValidStepReference(value: Record<string, unknown>, path: string): StepReference {
  const location = path || 'input';
  if (typeof value.$step !== 'string' || value.$step.trim().length === 0) {
    throw new Error(`Malformed $step reference at '${location}': $step must be a non-empty string`);
  }
  if (value.field !== undefined) {
    if (typeof value.field !== 'string' || value.field.trim().length === 0) {
      throw new Error(`Malformed $step reference at '${location}': field must be a non-empty string`);
    }
    return { $step: value.$step, field: value.field };
  }
  return { $step: value.$step };
}

/**
 * Shared recursive walker for $step references across nested objects and arrays.
 * Both static validation (extractStepReferences) and runtime execution
 * (resolveStepInput) delegate to this function.
 */
function walkStepValue(
  value: unknown,
  onStepRef: (ref: StepReference, path: string) => unknown,
  path: string
): unknown {
  if (Array.isArray(value)) {
    return value.map((item, idx) => walkStepValue(item, onStepRef, `${path}[${idx}]`));
  }

  if (isPlainObject(value)) {
    if (Object.prototype.hasOwnProperty.call(value, '$step')) {
      const ref = assertValidStepReference(value, path);
      return onStepRef(ref, path);
    }

    const mapped: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const nextPath = path ? `${path}.${key}` : key;
      mapped[key] = walkStepValue(entry, onStepRef, nextPath);
    }
    return mapped;
  }

  return value;
}

export function extractStepReferences(input: unknown): StepReference[] {
  const refs: StepReference[] = [];
  walkStepValue(
    input,
    (ref) => {
      refs.push(ref);
      return ref;
    },
    ''
  );
  return refs;
}

export function resolveStepInput(
  input: unknown,
  resolveRef: (ref: StepReference, path: string) => unknown
): unknown {
  return walkStepValue(input, resolveRef, '');
}

function validateNodeAgainstSchema(
  value: unknown,
  schema: JsonSchemaNode,
  path: string,
  allowStepRefs: boolean
): string | null {
  if (allowStepRefs && isStepReference(value)) {
    return null;
  }

  const label = path || 'input';

  if (schema.type) {
    switch (schema.type) {
      case 'object':
        if (!isPlainObject(value)) {
          return `${label} must be a plain object`;
        }
        break;
      case 'array':
        if (!Array.isArray(value)) {
          return `${label} must be an array`;
        }
        break;
      case 'string':
        if (typeof value !== 'string') {
          return `${label} must be a string`;
        }
        break;
      case 'number':
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          return `${label} must be a finite number`;
        }
        break;
      case 'integer':
        if (typeof value !== 'number' || !Number.isInteger(value)) {
          return `${label} must be an integer`;
        }
        break;
      case 'boolean':
        if (typeof value !== 'boolean') {
          return `${label} must be a boolean`;
        }
        break;
      case 'null':
        if (value !== null) {
          return `${label} must be null`;
        }
        break;
      default:
        break;
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `${label} must be one of [${schema.enum.map((v) => JSON.stringify(v)).join(', ')}]`;
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      return `${label} must be >= ${schema.minimum}`;
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      return `${label} must be <= ${schema.maximum}`;
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      return `${label} must have at least ${schema.minItems} item(s)`;
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      return `${label} must have at most ${schema.maxItems} item(s)`;
    }
    if (schema.items && isPlainObject(schema.items)) {
      for (let idx = 0; idx < value.length; idx++) {
        const itemErr = validateNodeAgainstSchema(
          value[idx],
          schema.items as JsonSchemaNode,
          `${label}[${idx}]`,
          allowStepRefs
        );
        if (itemErr) return itemErr;
      }
    }
  }

  if (isPlainObject(value)) {
    const requiredKeys = Array.isArray(schema.required) ? schema.required : [];
    for (const reqKey of requiredKeys) {
      if (
        !Object.prototype.hasOwnProperty.call(value, reqKey) ||
        value[reqKey] === undefined
      ) {
        return `missing required field '${path ? `${path}.${reqKey}` : reqKey}'`;
      }
    }

    const properties = isPlainObject(schema.properties) ? schema.properties : undefined;
    if (properties) {
      for (const [propKey, propSchema] of Object.entries(properties)) {
        if (!Object.prototype.hasOwnProperty.call(value, propKey)) continue;
        const propVal = value[propKey];
        if (propVal === undefined) continue;
        if (!isPlainObject(propSchema)) continue;

        const propErr = validateNodeAgainstSchema(
          propVal,
          propSchema as JsonSchemaNode,
          path ? `${path}.${propKey}` : propKey,
          allowStepRefs
        );
        if (propErr) return propErr;
      }

      if (schema.additionalProperties === false) {
        for (const key of Object.keys(value)) {
          if (!Object.prototype.hasOwnProperty.call(properties, key)) {
            return `unexpected property '${path ? `${path}.${key}` : key}'`;
          }
        }
      }
    }
  }

  return null;
}

/**
 * Validates a step input object against a tool's declared JSON Schema.
 * Returns null when valid, or a descriptive error string when invalid.
 */
export function validateInputAgainstSchema(
  input: unknown,
  schema: Record<string, unknown>,
  options: SchemaValidationOptions = {}
): string | null {
  if (!isPlainObject(input)) {
    return 'step input must be a plain object';
  }
  const allowStepRefs = options.allowStepRefs ?? false;
  return validateNodeAgainstSchema(input, schema as JsonSchemaNode, '', allowStepRefs);
}
