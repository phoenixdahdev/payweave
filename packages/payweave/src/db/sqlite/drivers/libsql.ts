/**
 * `@libsql/client` backend for the sqlite adapter. This module is the ONLY
 * place that touches an `@libsql/client`
 * `Client` instance; `../index.ts` dynamically imports the driver package and
 * passes the resulting instance in here, so core/`payweave` never pulls
 * `@libsql/client` into its module graph.
 */
import { beginCommitTransaction } from "../runner";
import type { RawDriver, RawResult } from "../runner";
import type { LibsqlClientLike, LibsqlExecutable } from "../url";

export class LibsqlRaw implements RawDriver {
  readonly #client: LibsqlExecutable;

  constructor(client: LibsqlExecutable) {
    this.#client = client;
  }

  async exec(sql: string, params: readonly unknown[] = []): Promise<RawResult> {
    const result = await this.#client.execute({ sql, args: params });
    return { rows: result.rows };
  }

  // A pooled client (0.18 and later) borrows a connection per `execute` and
  // rolls it back on release, so `BEGIN IMMEDIATE` sent as its own `execute`
  // would already be gone by the next statement. The client's transaction API
  // keeps the one connection until `commit`/`rollback`.
  async transaction<T>(fn: (tx: RawDriver) => Promise<T>): Promise<T> {
    const begin = (this.#client as LibsqlClientLike).transaction;
    if (typeof begin !== "function") {
      return beginCommitTransaction(this, fn);
    }
    const tx = await begin.call(this.#client, "write");
    try {
      const result = await fn(new LibsqlRaw(tx as unknown as LibsqlExecutable));
      await tx.commit();
      return result;
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
  }
}
