# SQL checkpoint fixtures

These SQLite and PostgreSQL dumps capture running machines in SQL format `0x4D4F5401`. Their JSON files contain the timelines read before shutdown, the two keys that handlers had received, and one exported chart. Keep the chart declarations and recorded files together.

Several tests replay them. They check the schema, compare the timelines and finish pending work.

The first uses `charts.ts`. The held order has a large receipt in its history bookmark. A parked alarm retains its own large field through redrive. A note keeps the branch that each message ran, beside a large field. A press still owes two settlements, and both keep their numbers. A weighted pool has a holder and a request waiting in each class, and its saved totals decide who is next. A payment and an alert that were interrupted run again with the key they had before. Other cases cover queued messages, receipts, children, grants, retries, timers and terminal results.

The second uses `handover.ts`, for work on its way to another machine or to an outside store:

- A crew has keyed children with children of their own, and a large input that both sides save apart. One crew was upgraded as a tree. Others still owe a child its start, a message or a stop, and one child owes its crew a report and a result.
- A van belongs to a machine other than its drivers. Two of them wait, and the urgent one asked last.
- Pages are still being prepared, abandoned, consumed or expired.
- One inbox is parked behind a message it could not hear. Another was resumed and still owes itself those messages, with a newer one held behind them.
- An upgrade of a season got as far as its race and its first runner, and then stopped. The runner fell and the race started another in a later step.
- One machine ended with an error, and another escalated one.

The rest use `rules.ts`, for what a release saves of a chart itself and of a request:

- A harbour has a version, and names the releases that it can read out of order. Two of its pools have one name, and a ship uses the outer one. Its first states are written in reverse order. One of its rules puts out a lamp by name.
- A kiosk is a renamed chart. Rules of its root took two steps, one with data for the next state and one with the defaults. The exported chart explains them without the code.
- A house has a component in a component, so the events of its bell have a longer address. The bell's Activity sent one event to its own machine and one to a listener, and nobody read them. Another event was accepted and still waits for its listener.
- A siren is parked, and its redrive is still running. The ID of that request has a quote and half of an emoji.

`sqlite-house.*` and `postgres-house.*` hold only that house, recorded later. Since then, a handler saves the name that the component itself gives its event, such as `Ring/`, and the machine looks up the full address. So a migration can move the bell while it rings.

Jobs and messages that were held back while recording have no due time in the dump, so they are due at once.

The [browser fixtures](../../../motive-browser/test/stored-format/README.md) hold most of the same machines as IndexedDB databases.

Treat the dumps as fixed inputs. If replay fails, investigate the reader, writer and timeline before changing the fixture.
