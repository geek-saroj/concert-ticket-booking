import { type ArgumentMetadata, Injectable, StandardSchemaValidationPipe } from '@nestjs/common';
import { type FieldError, ValidationFailedError } from '../errors/domain-error.js';

/** One issue as reported by any Standard Schema validator (Zod here). */
interface SchemaIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

/**
 * Validates `@Body`, `@Param` and `@Query` values against the Zod schema given to
 * the decorator. Failures become one `VALIDATION_FAILED` error whose paths say
 * where each problem is, for example `body.items.0.quantity` or `param.eventId`.
 */
@Injectable()
export class RequestValidationPipe extends StandardSchemaValidationPipe {
  override async transform<T>(value: T, metadata: ArgumentMetadata): Promise<T> {
    const { schema } = metadata;
    if (!schema || !this.toValidate(metadata)) {
      return value;
    }
    this.stripProtoKeys(value);
    const result = await this.validate<T>(value, schema);
    if (result.issues) {
      throw new ValidationFailedError(result.issues.map((issue) => toFieldError(issue, metadata)));
    }
    return result.value;
  }
}

function toFieldError(issue: SchemaIssue, metadata: ArgumentMetadata): FieldError {
  const segments: PropertyKey[] = [metadata.type];
  if (metadata.data !== undefined) {
    segments.push(metadata.data);
  }
  for (const segment of issue.path ?? []) {
    segments.push(typeof segment === 'object' ? segment.key : segment);
  }
  return { path: segments.map(String).join('.'), message: issue.message };
}
