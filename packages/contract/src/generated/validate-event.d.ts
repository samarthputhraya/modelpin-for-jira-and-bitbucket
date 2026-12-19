// Types for the generated standalone validator (validate-event.js). Hand-written; the .js file is generated.
import type { ErrorObject } from "ajv";

interface StandaloneValidate {
  (data: unknown): boolean;
  errors?: ErrorObject[] | null;
}

declare const validate: StandaloneValidate;
export default validate;
