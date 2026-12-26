/** The provider answered that the key is invalid or not allowed, so it did no
 * work and bills nothing. Goes by the HTTP status alone: error text can contain
 * "401" for any reason. */
export function isRejectedKey(error: unknown): boolean {
  const status =
    typeof error === "object" && error !== null && "statusCode" in error
      ? error.statusCode
      : undefined;
  return status === 401 || status === 403;
}
