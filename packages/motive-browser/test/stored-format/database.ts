/** An IndexedDB database as text: its version, how each store is made, and the rows in the order of their keys.
 * A row holds its own key, and has nothing that JSON cannot hold. */
export interface Saved {
  readonly version: number
  readonly stores: Readonly<Record<string, Store>>
}
export type Row = Readonly<Record<string, unknown>>
interface Store {
  readonly keyPath: string | string[] | null
  readonly indexes: Readonly<
    Record<string, { readonly keyPath: string | string[]; readonly unique: boolean }>
  >
  readonly rows: readonly Row[]
}

export const answer = <A>(request: IDBRequest<A>) =>
  new Promise<A>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** The rows of one store as they are now. */
export async function read(factory: IDBFactory, name: string, store: string): Promise<readonly Row[]> {
  const db = await answer(factory.open(name))
  const rows = await answer(db.transaction(store, "readonly").objectStore(store).getAll())
  db.close()
  return rows
}
export async function save(factory: IDBFactory, name: string): Promise<Saved> {
  const db = await answer(factory.open(name))
  const names = [...db.objectStoreNames]
  // One transaction, so that every row is from the same moment.
  const tx = db.transaction(names, "readonly")
  const stores = names.map(async (name) => {
    const { keyPath, indexNames } = tx.objectStore(name)
    const indexes = [...indexNames].map((index) => {
      const { keyPath, unique } = tx.objectStore(name).index(index)
      return [index, { keyPath, unique }]
    })
    return [
      name,
      { keyPath, indexes: Object.fromEntries(indexes), rows: await answer(tx.objectStore(name).getAll()) },
    ]
  })
  const saved = { version: db.version, stores: Object.fromEntries(await Promise.all(stores)) }
  db.close()
  return saved
}

export async function load(factory: IDBFactory, name: string, saved: Saved): Promise<void> {
  const opening = factory.open(name, saved.version)
  opening.onupgradeneeded = () => {
    for (const [name, { keyPath, indexes, rows }] of Object.entries(saved.stores)) {
      const store = opening.result.createObjectStore(name, { keyPath })
      for (const [index, { keyPath, unique }] of Object.entries(indexes))
        store.createIndex(index, keyPath, { unique })
      for (const row of rows) store.add(row)
    }
  }
  ;(await answer(opening)).close()
}
