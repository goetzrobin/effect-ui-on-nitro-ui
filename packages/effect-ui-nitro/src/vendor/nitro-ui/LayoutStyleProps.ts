// Copied from Nitro UI 0.2.0 (commit 8610446), packages/nitro-ui-renderer/src/types/LayoutStyleProps.ts.
// MIT licence, copyright (c) 2026 Margelo; see ./LICENSE. Unchanged.
export type LayoutLength = number | `${number}%`;

export interface LayoutStyleProps {
  /** Defaults to relative. Absolute positioning removes the view from flex flow. */
  position?: "static" | "relative" | "absolute";
  /** Top offset in points or percent. Removing it clears the offset. */
  top?: LayoutLength;
  /** Right offset in points or percent. Removing it clears the offset. */
  right?: LayoutLength;
  /** Bottom offset in points or percent. Removing it clears the offset. */
  bottom?: LayoutLength;
  /** Left offset in points or percent. Removing it clears the offset. */
  left?: LayoutLength;
  flex?: number;
  flexDirection?: "column" | "column-reverse" | "row" | "row-reverse";
  flexWrap?: "nowrap" | "wrap" | "wrap-reverse";
  gap?: LayoutLength;
  rowGap?: LayoutLength;
  columnGap?: LayoutLength;
  flexShrink?: number;
  flexGrow?: number;
  justifyContent?:
    | "flex-start"
    | "flex-end"
    | "center"
    | "space-between"
    | "space-around"
    | "space-evenly";
  alignItems?: "flex-start" | "flex-end" | "center" | "stretch" | "baseline";
  alignSelf?:
    | "auto"
    | "flex-start"
    | "flex-end"
    | "center"
    | "stretch"
    | "baseline";
  width?: LayoutLength;
  height?: LayoutLength;
  /** Width divided by height when one dimension is automatic. */
  aspectRatio?: number;
  minWidth?: LayoutLength;
  /** A point limit or a percentage of the containing block's width. */
  maxWidth?: LayoutLength;
  minHeight?: LayoutLength;
  maxHeight?: LayoutLength;
  margin?: "auto" | LayoutLength;
  marginHorizontal?: "auto" | LayoutLength;
  marginVertical?: "auto" | LayoutLength;
  marginTop?: "auto" | LayoutLength;
  marginBottom?: "auto" | LayoutLength;
  marginLeft?: "auto" | LayoutLength;
  marginRight?: "auto" | LayoutLength;
  padding?: LayoutLength;
  paddingTop?: LayoutLength;
  paddingBottom?: LayoutLength;
  paddingLeft?: LayoutLength;
  paddingRight?: LayoutLength;
  paddingHorizontal?: LayoutLength;
  paddingVertical?: LayoutLength;
  overflow?: "visible" | "hidden" | "scroll";
  borderWidth?: number;
}
