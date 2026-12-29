import type { Frame } from "@radiantops/motive"

// The program and Resource definitions are executable declarations. Serialize
// the instance data, including all work, grants and provider records.
export function serialize(frame: Frame) {
  const { program: _program, ...data } = frame
  return JSON.stringify({
    ...data,
    facets: {
      ...data.facets,
      providers: Object.values(frame.facets.providers).map(({ resource, ...p }) => ({
        ...p,
        resource: resource.tag,
      })),
    },
  })
}
