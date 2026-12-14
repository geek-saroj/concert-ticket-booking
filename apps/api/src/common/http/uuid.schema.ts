import { z } from 'zod';

/**
 * Ids are compared as strings in application code and PostgreSQL returns them
 * in lower case, so every id is normalised to lower case as it enters.
 */
export const uuidSchema = z.uuid().toLowerCase();
