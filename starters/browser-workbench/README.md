# Inspect a durable ticket in two tabs

A SharedWorker owns ticket 42 and its fifteen-minute review timer. Each tab has its own inspector. Pin a step in one tab while the other follows new assignments, or try a different assignment in a simulation.

## Run the workbench

Copy this directory, including its `.gitignore`, outside the workspace. Use Node 24.12 or later, pnpm 12.25.1 and a registry with the pinned Motive 0.1.1 packages.

```sh
pnpm install
pnpm run typecheck
pnpm run lint
pnpm run build
pnpm start
```

Open the printed localhost URL in two tabs of the same browser profile. The browser needs SharedWorker, Web Locks, Web Crypto and IndexedDB. Vite bundles the page, the ticket SharedWorker and a separate ELK layout worker. For other hosts, serve the complete `dist` directory over HTTPS.

## Try a different assignment

1. Open **State**. A new ticket starts unassigned at step 1. The first tab assigns it to Sam at step 2. Find the review countdown under **Armed timers**.
2. Select step 1, choose **Fork Here**, then **Assign**. Enter another name and use **Send to fork**. Compare the simulated assignment with Sam on the live ticket.
3. Close the fork and return to **Live**. Open **Send**, choose **Pause**, enter a reason and send to live. Both tabs see the step. **Resume** restores Sam and preserves the review deadline.
4. Reload the page. The ticket and its recent diary survive. **Resolve** ends the timer. Open `?ticket=43` to try another instance.

[The chart](src/ticket.ts) mounts Review on Ticket and restarts it after each firing. [The worker](src/worker.ts) holds one Web Lock until it exits, writes to strict IndexedDB storage, and releases the lock on shutdown. Keep the same lock name across versions sharing this database and namespace.

[The page](src/app.ts) binds a resident client, joins timeline rows to the corresponding checkpoint and keeps decoded frames for forks. The inspector displays up to 64 steps from a store retaining 128. Pinning a row freezes the clock at commit time. A fork starts fresh simulated timer durations. A live send always goes to the current ticket, even when viewing an old row.

Closing the last tab can stop the worker. Recovery uses the stored deadline when you return. Browser eviction or clearing site data can delete the ticket. This example has no server backup or cross-device synchronization. For a shared server with authenticated WebSocket clients, see the [Ticket Alchemy starter](https://github.com/Radiant-Apps/motive/tree/main/starters/ticket-alchemy).
