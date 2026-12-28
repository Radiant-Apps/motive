import { Effect } from "effect"
import type { Fragment } from "effect/sql/Statement"
import { coordinateColumns, failure, type Database, type Target } from "./Database.js"
import { coordinates, type Head } from "./Heads.js"

/** A running machine waits for the result of every child that it lists as
 * running. Refuse if one of these births has ended and owes no result any more:
 * its parent would wait for ever. The status does not tell. A cancelled child
 * has no result, a later migration can have changed how a child ended, and
 * `parked` hides whether a machine had ended before. A result that is still owed
 * waits with the child, or in the line (`Held`) of a parent that was busy. What
 * waits in the child's own line is for the child itself. */
export function expectResults(db: Database, parents: readonly Target[], child?: Target) {
  const { sql, pg } = db
  const json = (column: string) =>
    pg ? sql`(${db.readable(sql.literal(column))})::jsonb` : sql.literal(column)
  const text = (value: Fragment, name: string) =>
    pg
      ? sql`${value}->>${sql.literal(`'${name}'`)}`
      : sql`json_extract(${value},${sql.literal(`'$.${name}'`)})`
  const work = pg ? sql`jsonb_each(${json("p.head_json")}->'work')` : sql`json_each(p.head_json,'$.work')`
  const single = pg ? sql`(e.value->'single')` : sql`json_extract(e.value,'$.single')`
  const owner = pg
    ? sql`${json("d.origin_json")}->'owner'->>'instanceId'`
    : sql`json_extract(d.origin_json,'$.owner.instanceId')`
  const member = json("m.member_json")
  // A parent can have had very many children, and thousands of results can wait in
  // its line. So read its state and its line once, and not again for each child.
  // Without `IS TRUE`, PostgreSQL makes a join of the lookup and does just that.
  // Compare the status there too. With old statistics it can go through all members
  // once for each parent, and a condition here would open their JSON every time.
  return Effect.flatMap(
    sql<Pick<Head, "chart_name" | "instance_id">>`WITH parents AS (
        SELECT chart_name,instance_id,head_json FROM ${db.table("heads")}
        WHERE (chart_name,instance_id) IN (${db.rows(coordinates(parents), coordinateColumns)})
          AND status IN ('running','parked')
      ), listed(ref,attempt,status) AS (
        SELECT ${text(single, "ref")},CAST(${text(single, "attempt")} AS INTEGER),${text(single, "status")}
          FROM parents AS p CROSS JOIN ${work} AS e
        UNION ALL
        SELECT ${text(member, "ref")},CAST(${text(member, "attempt")} AS INTEGER),${text(member, "status")}
          FROM parents AS p JOIN ${db.table("members")} AS m
            ON (m.chart_name,m.instance_id)=(p.chart_name,p.instance_id)
      ) SELECT b.parent_chart AS chart_name,b.parent_instance AS instance_id FROM ${db.table("births")} AS b
      JOIN ${db.table("heads")} AS h ON (h.chart_name,h.instance_id)=(b.child_chart,b.child_instance)
      WHERE ${child ? sql`(b.child_chart,b.child_instance)=(${child.chartName},${child.instanceId})` : sql`true`}
        AND (b.parent_chart,b.parent_instance) IN (SELECT chart_name,instance_id FROM parents)
        AND ((b.generation,b.attempt,'Running') IN (SELECT ref,attempt,status FROM listed)) IS TRUE
        AND h.status NOT IN ('unborn','running')
        AND (h.status<>'parked' OR ${text(json("h.head_json"), "status")}<>'Running')
        AND NOT EXISTS (SELECT 1 FROM ${db.table("duties")} AS d WHERE d.kind='ChildOutcome' AND d.source<>'Held'
          AND (d.chart_name,d.instance_id)=(b.child_chart,b.child_instance))
        AND b.child_instance NOT IN (SELECT ${owner} FROM parents AS p JOIN ${db.table("duties")} AS d
          ON (d.chart_name,d.instance_id)=(p.chart_name,p.instance_id)
          WHERE d.kind='ChildOutcome' AND d.source='Held' AND ${owner} IS NOT NULL) LIMIT 1`,
    ([row]) =>
      row
        ? Effect.fail(
            failure(
              { chartName: row.chart_name, instanceId: row.instance_id },
              "ChildMigrationAcknowledgementMismatch",
              "A child has ended and owes no result",
            ),
          )
        : Effect.void,
  )
}
