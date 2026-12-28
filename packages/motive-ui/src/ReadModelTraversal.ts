import type * as ReadModel from "./ReadModel.js"

/** Return every state fact in canonical semantic and document order. */
export const stateFactsInSemanticOrder = (
  model: ReadModel.StatechartReadModel,
): ReadonlyArray<ReadModel.StateFact> => {
  const byPath = new Map<string, ReadModel.StateFact>()
  const visit = (state: ReadModel.StateFact): void => {
    byPath.set(state.identity.path, state)
    state.children.forEach(visit)
  }
  visit(model.root)
  return model.semanticOrder.flatMap((path) => {
    const state = byPath.get(path)
    return state === undefined ? [] : [state]
  })
}
