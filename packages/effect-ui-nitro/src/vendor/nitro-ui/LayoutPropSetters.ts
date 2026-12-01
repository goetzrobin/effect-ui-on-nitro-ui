// Copied from Nitro UI 0.2.0 (commit 8610446), packages/nitro-ui-renderer/src/LayoutPropSetters.ts,
// and its types/LayoutStyleProps.ts and getViewLayoutNode.ts. MIT licence, copyright (c) 2026 Margelo;
// see ./LICENSE. Nitro UI does not export these from a path without React.
// Changes: the imports point at this package's own view type. The code is unchanged.
import type { NLAlignment, NLEdge, NLFlexDirection, NLFlexWrap, NLJustification, NLNodeRef } from 'nitro-ui-layout'
import type { NView as View } from '../../nitro/types.ts'
import type { LayoutLength, LayoutStyleProps } from './LayoutStyleProps.ts'
import { getViewLayoutNode } from './getViewLayoutNode.ts'

const directions = new Map<LayoutStyleProps['flexDirection'], NLFlexDirection>([
  ['row', nitroLayout.NLRow],
  ['row-reverse', nitroLayout.NLRowReverse],
  ['column', nitroLayout.NLColumn],
  ['column-reverse', nitroLayout.NLColumnReverse],
])
const wraps = new Map<LayoutStyleProps['flexWrap'], NLFlexWrap>([
  ['nowrap', nitroLayout.NLNoWrap],
  ['wrap', nitroLayout.NLWrap],
  ['wrap-reverse', nitroLayout.NLWrapReverse],
])
const alignments = new Map<LayoutStyleProps['alignSelf'], NLAlignment>([
  ['auto', nitroLayout.NLAlignAuto],
  ['stretch', nitroLayout.NLAlignStretch],
  ['flex-start', nitroLayout.NLAlignStart],
  ['flex-end', nitroLayout.NLAlignEnd],
  ['center', nitroLayout.NLAlignCenter],
  ['baseline', nitroLayout.NLAlignBaseline],
])
const justifications = new Map<LayoutStyleProps['justifyContent'], NLJustification>([
  ['flex-start', nitroLayout.NLJustifyStart],
  ['center', nitroLayout.NLJustifyCenter],
  ['flex-end', nitroLayout.NLJustifyEnd],
  ['space-between', nitroLayout.NLJustifySpaceBetween],
  ['space-around', nitroLayout.NLJustifySpaceAround],
  ['space-evenly', nitroLayout.NLJustifySpaceEvenly],
])

const positions = {
  absolute: nitroLayout.NLAbsolute,
  relative: nitroLayout.NLRelative,
  static: nitroLayout.NLStatic,
}
const overflows = {
  visible: nitroLayout.NLOverflowVisible,
  hidden: nitroLayout.NLOverflowHidden,
  scroll: nitroLayout.NLOverflowScroll,
}
const emptyLayout: LayoutStyleProps = {}

// Mark the physical edges affected by a shorthand once, even when individual
// edges change in the same commit. Explicit edges take precedence.
const enum Field {
  Width = 1,
  Height = 1 << 1,
  Grow = 1 << 2,
  Shrink = 1 << 3,
  Basis = 1 << 4,
  Direction = 1 << 5,
  Justify = 1 << 6,
  Items = 1 << 7,
  Self = 1 << 8,
  Position = 1 << 9,
  Left = 1 << 10,
  Right = 1 << 11,
  Top = 1 << 12,
  Bottom = 1 << 13,
  MarginLeft = 1 << 14,
  MarginRight = 1 << 15,
  MarginTop = 1 << 16,
  MarginBottom = 1 << 17,
  PaddingLeft = 1 << 18,
  PaddingRight = 1 << 19,
  PaddingTop = 1 << 20,
  PaddingBottom = 1 << 21,
  Border = 1 << 22,
  Overflow = 1 << 23,
  Wrap = 1 << 24,
  RowGap = 1 << 25,
  ColumnGap = 1 << 26,
  MinWidth = 1 << 27,
  MaxWidth = 1 << 28,
  MinHeight = 1 << 29,
  MaxHeight = 1 << 30,
  AspectRatio = 1 << 31,
}
const fields: Record<keyof LayoutStyleProps, number> = {
  width: Field.Width,
  height: Field.Height,
  aspectRatio: Field.AspectRatio,
  minWidth: Field.MinWidth,
  maxWidth: Field.MaxWidth,
  minHeight: Field.MinHeight,
  maxHeight: Field.MaxHeight,
  flex: Field.Grow | Field.Shrink | Field.Basis,
  flexGrow: Field.Grow,
  flexShrink: Field.Shrink,
  flexDirection: Field.Direction,
  flexWrap: Field.Wrap,
  gap: Field.RowGap | Field.ColumnGap,
  rowGap: Field.RowGap,
  columnGap: Field.ColumnGap,
  justifyContent: Field.Justify,
  alignItems: Field.Items,
  alignSelf: Field.Self,
  position: Field.Position,
  left: Field.Left,
  right: Field.Right,
  top: Field.Top,
  bottom: Field.Bottom,
  marginLeft: Field.MarginLeft,
  marginRight: Field.MarginRight,
  marginTop: Field.MarginTop,
  marginBottom: Field.MarginBottom,
  marginHorizontal: Field.MarginLeft | Field.MarginRight,
  marginVertical: Field.MarginTop | Field.MarginBottom,
  margin: Field.MarginLeft | Field.MarginRight | Field.MarginTop | Field.MarginBottom,
  paddingLeft: Field.PaddingLeft,
  paddingRight: Field.PaddingRight,
  paddingTop: Field.PaddingTop,
  paddingBottom: Field.PaddingBottom,
  paddingHorizontal: Field.PaddingLeft | Field.PaddingRight,
  paddingVertical: Field.PaddingTop | Field.PaddingBottom,
  padding: Field.PaddingLeft | Field.PaddingRight | Field.PaddingTop | Field.PaddingBottom,
  borderWidth: Field.Border,
  overflow: Field.Overflow,
}

function parsePercent(value: `${number}%`): number {
  const numeric = value.slice(0, -1)
  const percent = Number(numeric)
  if (!value.endsWith('%') || numeric.trim() === '' || !Number.isFinite(percent)) {
    throw new TypeError(`Invalid layout percentage: ${value}`)
  }
  return percent
}

function setLength(node: NLNodeRef, value: LayoutLength, setter: typeof nitroLayout.NLSetWidth): void {
  if (typeof value === 'number') {
    setter(node, value, nitroLayout.NLPoint)
  } else {
    const percent = parsePercent(value)
    setter(node, percent, nitroLayout.NLPercent)
  }
}

function setEdgeLength(node: NLNodeRef, edge: NLEdge, value: LayoutLength, setter: typeof nitroLayout.NLSetInset): void {
  if (typeof value === 'number') {
    setter(node, edge, value, nitroLayout.NLPoint)
  } else {
    const percent = parsePercent(value)
    setter(node, edge, percent, nitroLayout.NLPercent)
  }
}

function marginLength(value: LayoutLength | 'auto' | undefined): LayoutLength {
  return value === 'auto' ? Number.NaN : value ?? 0
}

function gapLength(axisGap: LayoutLength | undefined, gap: LayoutLength | undefined): LayoutLength {
  if (axisGap != null && !Number.isNaN(axisGap)) return axisGap
  return gap ?? 0
}

export function applyLayoutProps(view: View, props?: LayoutStyleProps, previousProps?: LayoutStyleProps): void {
  if (props === previousProps) return
  const next = props ?? emptyLayout
  const previous = previousProps ?? emptyLayout
  let changed = 0
  let key: keyof LayoutStyleProps
  for (key in next) {
    if (next[key] !== previous[key]) changed |= fields[key]
  }
  for (key in previous) {
    if (!(key in next) && previous[key] !== undefined) changed |= fields[key]
  }
  if (changed === 0) return

  const node = getViewLayoutNode(view)
  if (changed & Field.Overflow) {
    const overflow = next.overflow ?? 'visible'
    nitroLayout.NLSetOverflow(node, overflows[overflow])
    view.clipsToBounds = overflow !== 'visible'
  }
  if (changed & Field.Width) setLength(node, next.width ?? Number.NaN, nitroLayout.NLSetWidth)
  if (changed & Field.Height) setLength(node, next.height ?? Number.NaN, nitroLayout.NLSetHeight)
  if (changed & Field.AspectRatio) nitroLayout.NLSetAspectRatio(node, next.aspectRatio ?? Number.NaN)
  if (changed & Field.MinWidth) setLength(node, next.minWidth ?? Number.NaN, nitroLayout.NLSetMinWidth)
  if (changed & Field.MaxWidth) setLength(node, next.maxWidth ?? Number.NaN, nitroLayout.NLSetMaxWidth)
  if (changed & Field.MinHeight) setLength(node, next.minHeight ?? Number.NaN, nitroLayout.NLSetMinHeight)
  if (changed & Field.MaxHeight) setLength(node, next.maxHeight ?? Number.NaN, nitroLayout.NLSetMaxHeight)

  const flex = next.flex ?? 0
  if (changed & Field.Grow) {
    const grow = next.flexGrow ?? Math.max(0, flex)
    nitroLayout.NLSetFlexGrow(node, grow)
  }
  if (changed & Field.Shrink) {
    const shrink = next.flexShrink ?? Math.max(0, -flex)
    nitroLayout.NLSetFlexShrink(node, shrink)
  }
  if (changed & Field.Basis) {
    const basis = flex > 0 ? 0 : Number.NaN
    nitroLayout.NLSetFlexBasis(node, basis)
  }
  if (changed & Field.Direction) {
    const direction = directions.get(next.flexDirection) ?? nitroLayout.NLColumn
    nitroLayout.NLSetFlexDirection(node, direction)
  }
  if (changed & Field.Wrap) {
    const wrap = wraps.get(next.flexWrap) ?? nitroLayout.NLNoWrap
    nitroLayout.NLSetFlexWrap(node, wrap)
  }
  if (changed & Field.RowGap) {
    const rowGap = gapLength(next.rowGap, next.gap)
    setLength(node, rowGap, nitroLayout.NLSetRowGap)
  }
  if (changed & Field.ColumnGap) {
    const columnGap = gapLength(next.columnGap, next.gap)
    setLength(node, columnGap, nitroLayout.NLSetColumnGap)
  }
  if (changed & Field.Justify) {
    const justify = justifications.get(next.justifyContent) ?? nitroLayout.NLJustifyStart
    nitroLayout.NLSetJustifyContent(node, justify)
  }
  if (changed & Field.Items) {
    const items = alignments.get(next.alignItems) ?? nitroLayout.NLAlignStretch
    nitroLayout.NLSetAlignItems(node, items)
  }
  if (changed & Field.Self) {
    const self = alignments.get(next.alignSelf) ?? nitroLayout.NLAlignAuto
    nitroLayout.NLSetAlignSelf(node, self)
  }
  if (changed & Field.Position) {
    const position = next.position ?? 'relative'
    nitroLayout.NLSetPositionType(node, positions[position])
  }
  applyEdges(node, next, changed)
  if (changed & Field.Border) {
    const width = next.borderWidth ?? 0
    nitroLayout.NLSetBorder(node, nitroLayout.NLLeft, width)
    nitroLayout.NLSetBorder(node, nitroLayout.NLRight, width)
    nitroLayout.NLSetBorder(node, nitroLayout.NLTop, width)
    nitroLayout.NLSetBorder(node, nitroLayout.NLBottom, width)
    view.borderWidth = next.borderWidth
  }
}

function applyEdges(node: NLNodeRef, next: LayoutStyleProps, changed: number) {
  const relativeOffsets = next.position !== 'static'
  if (changed & (Field.Left | Field.Position)) {
    const left = relativeOffsets ? next.left : undefined
    setEdgeLength(node, nitroLayout.NLLeft, left ?? Number.NaN, nitroLayout.NLSetInset)
  }
  if (changed & (Field.Right | Field.Position)) {
    const right = relativeOffsets ? next.right : undefined
    setEdgeLength(node, nitroLayout.NLRight, right ?? Number.NaN, nitroLayout.NLSetInset)
  }
  if (changed & (Field.Top | Field.Position)) {
    const top = relativeOffsets ? next.top : undefined
    setEdgeLength(node, nitroLayout.NLTop, top ?? Number.NaN, nitroLayout.NLSetInset)
  }
  if (changed & (Field.Bottom | Field.Position)) {
    const bottom = relativeOffsets ? next.bottom : undefined
    setEdgeLength(node, nitroLayout.NLBottom, bottom ?? Number.NaN, nitroLayout.NLSetInset)
  }
  if (changed & Field.MarginLeft) {
    const left = marginLength(next.marginLeft ?? next.marginHorizontal ?? next.margin)
    setEdgeLength(node, nitroLayout.NLLeft, left, nitroLayout.NLSetMargin)
  }
  if (changed & Field.MarginRight) {
    const right = marginLength(next.marginRight ?? next.marginHorizontal ?? next.margin)
    setEdgeLength(node, nitroLayout.NLRight, right, nitroLayout.NLSetMargin)
  }
  if (changed & Field.MarginTop) {
    const top = marginLength(next.marginTop ?? next.marginVertical ?? next.margin)
    setEdgeLength(node, nitroLayout.NLTop, top, nitroLayout.NLSetMargin)
  }
  if (changed & Field.MarginBottom) {
    const bottom = marginLength(next.marginBottom ?? next.marginVertical ?? next.margin)
    setEdgeLength(node, nitroLayout.NLBottom, bottom, nitroLayout.NLSetMargin)
  }
  if (changed & Field.PaddingLeft) {
    const left = next.paddingLeft ?? next.paddingHorizontal ?? next.padding ?? 0
    setEdgeLength(node, nitroLayout.NLLeft, left, nitroLayout.NLSetPadding)
  }
  if (changed & Field.PaddingRight) {
    const right = next.paddingRight ?? next.paddingHorizontal ?? next.padding ?? 0
    setEdgeLength(node, nitroLayout.NLRight, right, nitroLayout.NLSetPadding)
  }
  if (changed & Field.PaddingTop) {
    const top = next.paddingTop ?? next.paddingVertical ?? next.padding ?? 0
    setEdgeLength(node, nitroLayout.NLTop, top, nitroLayout.NLSetPadding)
  }
  if (changed & Field.PaddingBottom) {
    const bottom = next.paddingBottom ?? next.paddingVertical ?? next.padding ?? 0
    setEdgeLength(node, nitroLayout.NLBottom, bottom, nitroLayout.NLSetPadding)
  }
}
