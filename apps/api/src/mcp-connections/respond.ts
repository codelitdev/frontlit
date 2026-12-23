import { McpConnectionError } from "./connections";

/** Runs the action and turns a problem into the response that explains it. */
export async function respond<S extends number, T>(
  status: S,
  action: () => Promise<T>,
) {
  try {
    return { status, body: await action() };
  } catch (error) {
    if (!(error instanceof McpConnectionError)) throw error;
    return {
      status: error.status,
      body: { error: error.code, error_description: error.message },
    } as any;
  }
}
