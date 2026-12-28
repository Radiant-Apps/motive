# Browser checkpoint fixtures

`browser.json` is an IndexedDB database of format 8, recorded while its machines were running. It holds each store with its key path, its indexes and its rows, and also the timelines and the two keys that handlers had received. It also has an exported chart, which nothing here reads.

The machines and their charts are the ones of the [SQL fixtures](../../../motive-cluster/test/stored-format/README.md), and `replay.ts` there says how each of them goes on. So a machine has to reach the same end from every database.

These are different here:

- **Four machines are missing:** `Tally/waiting`, `Inbox/draining`, `House/sending` and `House/telling`. They wait for messages that nobody has read. When this was recorded, the browser did not save those.
- **A house has a bell that still rings.** Its listener failed, so the machine is parked, and the bell is put off with it.
- **A worker ended during the upgrade of a season.** The race and its runner are done, and the season is still reserved for the upgrade.
- **A tally has forgotten a message.** The receipt is still there, without the answer.

`waiting.json` is a second, small database of the same format, recorded with the runtime of commit `6c65a8e6`. It has messages that a worker saved and nobody has read:

- **A tally has two events in line.** The first has a key, the second has none.
- **Another tally has an event and has not started.** The event is all that is saved of it.
- **An inbox is parked, and two events are put off with it.** They came while it failed. The second has a key.
- **A host has not started its guest yet.** What it owes the guest names its own release. The guest's next release cannot read it at first, so the host has to keep it and try again.

The two events of a line are stored in the opposite order, because a random name decides that.

Both were recorded with the simulated IndexedDB of the other tests. `stored-format.test.ts` replays them there. `cases.ts` says what each part has to do, and `record.ts` records both histories again.

[`real-browsers.mjs`](../real-browsers.mjs) does all this in Chromium, Firefox and WebKit, or in a browser that you open by hand. Its first lines say how to start it. Each browser stores both databases, and workers in it record both histories again. Then the browser is closed and opened. It has to find every database unchanged, and all machines have to go on.

The new recordings have to match the files here. `compare.ts` leaves out times, random names and what is made from these, and how often a message to a parked parent was tried. But it checks that the same names belong together and keep their format, that a timer, a retry or an expiry has the same delay everywhere it is saved, and that a receipt is kept as long as before. It does not compare the two keys, which the replay checks.

Treat both files as fixed inputs. If replay fails, investigate the reader, writer and timeline before changing a fixture.
