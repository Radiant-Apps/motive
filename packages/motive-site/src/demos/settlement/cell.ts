import { Resource } from "@radiantops/motive"

type Credit = { readonly credit: number }
type Delivery = Pick<Resource.Settlement<Resource.Base>, "_tag" | "order">

// Inside one transaction, for one provider and canonical key.
export function apply(
  current: Resource.SettlementCell<Credit> | undefined,
  delivery: Delivery,
  loadMaterial: () => Credit,
  save: (cell: Resource.SettlementCell<Credit>) => void,
) {
  const next = Resource.orderedSettlement(current, delivery, loadMaterial)
  if (next !== current) save(next)
  return next
}
