// tsl-textures ships plain JS. Each export takes a params object and returns a TSL node.
declare module "tsl-textures" {
  import type { Node } from "three/webgpu";
  type Params = Record<string, unknown>;
  export function caustics(p?: Params): Node<"vec3">;
  export function romanPaving(p?: Params): Node<"float">;
  export function turbulentSmoke(p?: Params): Node<"float">;
  export function perlinNoise(p?: Params): Node<"vec3">;
}
