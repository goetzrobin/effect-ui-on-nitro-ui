/**
 * The FluidMotion layer over the native module. Kept apart from the rest so
 * that tests and the fake never load nitro-core.
 */
import type { Layer } from 'effect'
import { Fluid } from '../Fluid.nitro'
import type { FluidApi } from '../types'
import { FluidMotion } from './FluidMotion'

export const FluidMotionLive: Layer.Layer<FluidMotion> = FluidMotion.layer(() => new Fluid() as unknown as FluidApi)
