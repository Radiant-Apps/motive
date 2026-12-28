/** The loader runs Conway's Life on a board as wide as the machine's deck. */
export const board = 15
export const generations = 12

type Generation = ReadonlySet<number>
const at = (x: number, z: number) => z * board + x

function pulsar(): Generation {
  const cells = new Set<number>()
  for (const along of [3, 4, 5, 9, 10, 11])
    for (const across of [1, 6, 8, 13]) {
      cells.add(at(along, across))
      cells.add(at(across, along))
    }
  return cells
}

// The pattern never reaches the edge of the board, so neighbours beyond it are dead.
function step(live: Generation): Generation {
  const next = new Set<number>()
  for (let z = 0; z < board; z++)
    for (let x = 0; x < board; x++) {
      let neighbours = 0
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, nz] = [x + dx, z + dz]
          if ((dx || dz) && nx >= 0 && nx < board && nz >= 0 && nz < board && live.has(at(nx, nz)))
            neighbours++
        }
      if (neighbours === 3 || (neighbours === 2 && live.has(at(x, z)))) next.add(at(x, z))
    }
  return next
}

export interface PulsarTile {
  readonly x: number
  readonly z: number
  /** How many of the pattern's three generations this cell lives for. */
  readonly lives: 1 | 2 | 3
  /** Generations until it first turns over, less one. */
  readonly phase: number
  /** Live in the first generation, which is also where the loader comes to rest. */
  readonly rest: boolean
  /** Distance from the middle in quarters of the board. The exit runs outwards. */
  readonly ring: number
}

/** Every cell that is ever live, in the order they stand from the back corner forward. */
export function pulsarTiles(): readonly PulsarTile[] {
  const first = pulsar()
  const second = step(first)
  const cycle = [first, second, step(second)]
  const tiles: PulsarTile[] = []
  for (let z = 0; z < board; z++)
    for (let x = 0; x < board; x++) {
      const line = cycle.map((live) => live.has(at(x, z)))
      const lives = line.filter(Boolean).length
      if (lives !== 1 && lives !== 2 && lives !== 3) continue
      // Both animations end on a live generation. The phase says how far ahead this cell starts.
      const last = line.findIndex((live, i) => live && !line[(i + 1) % 3])
      const middle = (board - 1) / 2
      tiles.push({
        x,
        z,
        lives,
        phase: lives === 3 ? 0 : (5 - last) % 3,
        rest: line[0]!,
        ring: Math.round((Math.hypot(x - middle, z - middle) / Math.hypot(middle, middle)) * 4),
      })
    }
  return tiles.sort((a, b) => a.x + a.z - b.x - b.z || a.x - b.x)
}
