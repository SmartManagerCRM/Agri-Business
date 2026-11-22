export class BusinessError extends Error {
  constructor(public code: string, message: string, public kind: 'rejected' | 'conflict' = 'rejected') { super(message); }
}
/** Turn database constraint failures into stable, user-meaningful business errors. */
export function translatePgError(e: any): never {
  if (e instanceof BusinessError) throw e;
  switch (e?.code) {
    case '23505': throw new BusinessError('duplicate', 'a record with the same unique value already exists');
    case '23503': throw new BusinessError('invalid_reference', 'a referenced record does not exist in this business');
    case '23514': case '22003': case '22P02': throw new BusinessError('invalid_value', 'a value is out of the allowed range');
    case '23502': throw new BusinessError('missing_field', 'a required field is missing');
  }
  throw e;
}
