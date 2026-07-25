import { createMigrationSequence } from '@tldraw/store'
import { T } from '@tldraw/validate'

export const AGENCY_SHAPE_TYPE = 'agency'

export const agencyShapeProps = {
  w: T.positiveNumber,
  h: T.positiveNumber,
  kind: T.string,
  label: T.string,
  accent: T.string,
}

export const agencyShapeMigrations = createMigrationSequence({
  sequenceId: 'com.tldraw.shape.agency',
  sequence: [],
})
