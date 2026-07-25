import type { ReactElement } from 'react'
import {
  BaseBoxShapeUtil,
  Ellipse2d,
  HTMLContainer,
  Rectangle2d,
  type SvgExportContext,
  type TLShape,
} from 'tldraw'
import { AGENCY_SHAPE_TYPE, agencyShapeMigrations, agencyShapeProps } from '../../shared/agencySchema.js'
import { AgencyVisual } from './AgencyVisual.js'

declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    [AGENCY_SHAPE_TYPE]: { w: number; h: number; kind: string; label: string; accent: string }
  }
}

export type AgencyShape = TLShape<typeof AGENCY_SHAPE_TYPE>

function isRound(kind: string): boolean {
  return kind.endsWith('-token') || ['agency-marker', 'eerie-point', 'hidden-clue', 'secret-mechanism', 'hidden-camera'].includes(kind)
}

const ASPECT_LOCKED_KINDS = new Set([
  'agent-token', 'anomaly-token', 'agency-marker', 'eerie-point', 'hidden-clue', 'secret-mechanism', 'hidden-camera',
  'camera', 'recorder', 'radio', 'tablet', 'file', 'flashlight', 'key', 'toolbox', 'first-aid', 'firearm', 'cover',
  'hide-zone', 'clue-unknown', 'danger', 'numbered-point', 'streetlight', 'traffic-light', 'road-sign',
])

export class AgencyShapeUtil extends BaseBoxShapeUtil<AgencyShape> {
  static override type = AGENCY_SHAPE_TYPE
  static override props = agencyShapeProps
  static override migrations = agencyShapeMigrations

  override getDefaultProps(): AgencyShape['props'] {
    return { w: 96, h: 96, kind: 'agency-marker', label: '机构标记', accent: '#c73343' }
  }

  override isAspectRatioLocked(shape: AgencyShape): boolean {
    return ASPECT_LOCKED_KINDS.has(shape.props.kind)
  }

  override getGeometry(shape: AgencyShape) {
    return isRound(shape.props.kind)
      ? new Ellipse2d({ width: shape.props.w, height: shape.props.h, isFilled: true })
      : new Rectangle2d({ width: shape.props.w, height: shape.props.h, isFilled: true })
  }

  override component(shape: AgencyShape) {
    return <HTMLContainer className="agency-shape"><AgencyVisual shape={shape} /></HTMLContainer>
  }

  override getIndicatorPath(shape: AgencyShape) {
    const path = new Path2D()
    if (isRound(shape.props.kind)) path.ellipse(shape.props.w / 2, shape.props.h / 2, shape.props.w / 2, shape.props.h / 2, 0, 0, Math.PI * 2)
    else path.rect(0, 0, shape.props.w, shape.props.h)
    return path
  }

  override toSvg(shape: AgencyShape, _ctx: SvgExportContext): ReactElement {
    return <AgencyVisual shape={shape} />
  }
}

export const agencyShapeUtils = [AgencyShapeUtil]
