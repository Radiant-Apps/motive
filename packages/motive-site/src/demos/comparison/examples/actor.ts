import { assign, createActor, setup, SimulatedClock } from "xstate"

export interface Context {
  ticketId: string
  assignee?: string | undefined
  savedAssignee?: string | undefined
  reason?: string | undefined
  summary?: string | undefined
}
type Event =
  | { type: "Assign"; assignee: string }
  | { type: "Pause"; reason: string }
  | { type: "Resume" }
  | { type: "Resolve"; summary: string }

export function createTicket(manual: boolean) {
  const clock = new SimulatedClock()
  let reminders = 0
  let timer = "Not armed"
  const ticketMachine = setup({
    types: { context: {} as Context, events: {} as Event },
  }).createMachine({
    id: "ticket",
    context: { ticketId: "42" },
    initial: "working",
    states: {
      working: {
        initial: "unassigned",
        states: {
          unassigned: {
            on: {
              Assign: {
                target: "assigned",
                actions: assign({ assignee: ({ event }) => event.assignee }),
              },
            },
          },
          assigned: {
            entry: () => {
              timer = "Armed"
            },
            exit: () => {
              if (timer === "Armed") timer = "Cancelled"
            },
            after: {
              300000: {
                actions: () => {
                  timer = "Fired"
                  reminders++
                },
              },
            },
            on: {
              Resolve: {
                target: "#ticket.resolved",
                actions: assign({ summary: ({ event }) => event.summary }),
              },
            },
          },
          last: { type: "history", history: "deep" },
        },
        on: {
          Pause: {
            target: "paused",
            actions: assign(({ context, event }) => ({
              reason: event.reason,
              ...(manual && { savedAssignee: context.assignee, assignee: undefined }),
            })),
          },
        },
      },
      paused: {
        on: {
          Resume: {
            target: "working.last",
            actions: assign(({ context }) => ({
              reason: undefined,
              ...(manual && {
                assignee: context.savedAssignee,
                savedAssignee: undefined,
              }),
            })),
          },
        },
      },
      resolved: { type: "final" },
    },
  })
  const actor = createActor(ticketMachine, { clock }).start()
  return { actor, clock, reminder: () => ({ reminders, timer }) }
}
