// Nitro UI's layout setters read the global `nitroLayout` when they load, as on
// the phone. Install the fake one first.
import { installFakeLayout } from '../src/testing/FakeLayout.ts'

installFakeLayout()
