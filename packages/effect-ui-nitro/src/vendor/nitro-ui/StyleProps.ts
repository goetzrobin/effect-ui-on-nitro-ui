// Copied from Nitro UI 0.2.0 (commit 8610446), packages/nitro-ui-renderer/src:
// StylePropSetters.ts (the shared and container setters, without the image ones),
// PropSetter.ts, utils/arePropArraysEqual.ts, and the style types from components/View.ts.
// MIT licence, copyright (c) 2026 Margelo; see ./LICENSE.
// Changes: the imports point at this package's own view types, `processColor` comes
// from ../../color.ts (numbers and hex strings only), and the StrictMap type check
// on the shared setters is dropped. The setter code is unchanged.
import { processColor, type ColorValue } from "../../color.ts";
import type { NContainerView as ContainerView, NView as View, Point } from "../../nitro/types.ts";

export type TranslationStyleProps = {
  translateX?: number;
  translateY?: number;
  translateZ?: number;
};

export type ScaleStyleProps = {
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
};

export type RotationStyleProps = {
  /** Clockwise rotation around the view's center, in degrees. Layout keeps the unrotated frame. */
  rotate?: number;
};

/** A linear gradient used as a view background. */
export type LinearGradientBackground = {
  type: "linear-gradient";
  colors: ColorValue[];
  locations?: number[];
  start?: Point;
  end?: Point;
};

export type SharedStyleProps<Background = ColorValue> =
  Partial<Pick<View, "opacity" | "cornerRadius" | "maskedCorners" | "cornerCurve">> &
  TranslationStyleProps &
  ScaleStyleProps &
  RotationStyleProps & {
    borderColor?: ColorValue;
    /** A background fill. Omit to clear the fill. */
    background?: Background;
  };

export type BoxShadow = {
  offsetX: number;
  offsetY: number;
  blurRadius?: number;
  spreadDistance?: number;
  inset?: boolean;
  color: ColorValue;
};

export type StyleProps<Background = ColorValue | LinearGradientBackground> = SharedStyleProps<Background> & {
  /** Shadows ordered front to back. Requires Android API 31 or later. */
  boxShadow?: readonly BoxShadow[];
};

export type PropSetter<Target, Props extends object, Key extends PropertyKey = keyof Props> = (
  target: Target,
  props: Props,
  propName: Key,
  previousProps?: Props,
) => void;

/**
 * Takes an array of prop names, and a setter function.
 * Whenever one of the props in the group changes, the setter function will be called with all props.
 */
export function groupPropSetter<Target, Props extends object>(
  propNames: readonly (keyof Props)[],
  setter: (target: Target, props: Props) => void,
): PropSetter<Target, Props, PropertyKey> {
  return (target, props, propName, previousProps) => {
    for (const groupedPropName of propNames) {
      const value = props[groupedPropName];
      const previousValue = previousProps?.[groupedPropName];
      if (value === previousValue) {
        continue;
      }
      if (propName === groupedPropName) {
        setter(target, props);
      }
      return;
    }
  };
}

/** Benchmarked, fastest implementation for hermes to compare arrays */
export function arePropArraysEqual(
  values: readonly unknown[],
  previousValues: readonly unknown[],
): boolean {
  if (values.length !== previousValues.length) {
    return false;
  }
  const changedIndex = values.findIndex((value, index) => {
    const previousValue = previousValues[index];
    return value !== previousValue;
  });
  return changedIndex === -1;
}

type CommonStyleProps = Omit<SharedStyleProps, "background">;

const emptyStyleProps = {};

const translationPropSetter = groupPropSetter<View, CommonStyleProps>(
  ["translateX", "translateY", "translateZ"],
  (view, props) => {
    const translateX = props.translateX ?? 0;
    const translateY = props.translateY ?? 0;
    const translateZ = props.translateZ ?? 0;
    view.setTranslation(translateX, translateY, translateZ);
  },
);

const scalePropSetter = groupPropSetter<View, CommonStyleProps>(
  ["scale", "scaleX", "scaleY", "scaleZ"],
  (view, props) => {
    const scale = props.scale ?? 1;
    const scaleX = props.scaleX ?? scale;
    const scaleY = props.scaleY ?? scale;
    const scaleZ = props.scaleZ ?? scale;
    view.setScale(scaleX, scaleY, scaleZ);
  },
);

export const DEFAULTS = {
  opacity: 1,
  rotate: 0,
  cornerRadius: 0,
  cornerCurve: "circular",
} as const;

const sharedStylePropSetters = new Map<keyof CommonStyleProps, PropSetter<View, CommonStyleProps, PropertyKey>>([
  [
    "opacity",
    (view, props) => {
      view.opacity = props.opacity ?? DEFAULTS.opacity;
    },
  ],
  [
    "borderColor",
    (view, props) => {
      view.setBorderColor(props.borderColor === undefined ? undefined : processColor(props.borderColor));
    },
  ],
  [
    "cornerRadius",
    (view, props) => {
      view.cornerRadius = props.cornerRadius ?? DEFAULTS.cornerRadius;
    },
  ],
  [
    "maskedCorners",
    (view, props) => {
      view.maskedCorners = props.maskedCorners ?? [
        "topLeft",
        "topRight",
        "bottomLeft",
        "bottomRight",
      ];
    },
  ],
  [
    "cornerCurve",
    (view, props) => {
      view.cornerCurve = props.cornerCurve ?? DEFAULTS.cornerCurve;
    },
  ],
  ["translateX", translationPropSetter],
  ["translateY", translationPropSetter],
  ["translateZ", translationPropSetter],
  ["scale", scalePropSetter],
  ["scaleX", scalePropSetter],
  ["scaleY", scalePropSetter],
  ["scaleZ", scalePropSetter],
  [
    "rotate",
    (view, props) => {
      view.setRotation(props.rotate ?? DEFAULTS.rotate);
    },
  ],
]);

export const stylePropSetters = new Map<keyof SharedStyleProps, PropSetter<View, SharedStyleProps, PropertyKey>>(sharedStylePropSetters);
stylePropSetters.set("background", (view, props) => {
  view.setBackgroundColor(props.background === undefined ? undefined : processColor(props.background));
});

export const containerStylePropSetters = new Map<keyof StyleProps, PropSetter<ContainerView, StyleProps, PropertyKey>>(
  sharedStylePropSetters as Map<keyof StyleProps, PropSetter<ContainerView, StyleProps, PropertyKey>>,
);
containerStylePropSetters.set("background", (view, props, _, previousProps) => {
  const background = props.background;
  if (typeof background === "number" || typeof background === "string" || background === undefined) {
    view.setBackgroundColor(background === undefined ? undefined : processColor(background));
    return;
  }
  const previous = previousProps?.background;
  if (previous !== undefined && typeof previous === "object") {
    const sameGradient = areGradientsEqual(background, previous);
    if (sameGradient) {
      return;
    }
  }
  view.setBackgroundGradient({ ...background, colors: background.colors.map(processColor) });
});

function normalizeBoxShadow(shadow: BoxShadow) {
  const color = processColor(shadow.color);
  return {
    offsetX: shadow.offsetX,
    offsetY: shadow.offsetY,
    blurRadius: shadow.blurRadius ?? 0,
    spreadDistance: shadow.spreadDistance ?? 0,
    color: color,
    inset: shadow.inset ?? false,
  };
}

containerStylePropSetters.set("boxShadow", (view, props, _, previousProps) => {
  const shadows = props.boxShadow;
  const previous = previousProps?.boxShadow;
  if (shadows !== undefined && previous !== undefined && shadows.length === previous.length) {
    let index = 0;
    for (; index < shadows.length; index++) {
      const shadow = shadows[index];
      const previousShadow = previous[index];
      if (shadow === undefined || previousShadow === undefined) {
        break;
      }
      if (shadow !== previousShadow && (
        shadow.color !== previousShadow.color ||
        shadow.offsetX !== previousShadow.offsetX ||
        shadow.offsetY !== previousShadow.offsetY ||
        shadow.blurRadius !== previousShadow.blurRadius ||
        shadow.spreadDistance !== previousShadow.spreadDistance ||
        shadow.inset !== previousShadow.inset
      )) {
        break;
      }
    }
    if (index === shadows.length) {
      return;
    }
  }
  view.setBoxShadows(shadows?.map(normalizeBoxShadow) ?? []);
});

function areGradientsEqual(gradient: LinearGradientBackground, previous: LinearGradientBackground): boolean {
  const sameDirection = gradient.start?.x === previous.start?.x &&
    gradient.start?.y === previous.start?.y &&
    gradient.end?.x === previous.end?.x &&
    gradient.end?.y === previous.end?.y;
  if (sameDirection === false) {
    return false;
  }
  const sameColors = gradient.colors === previous.colors || arePropArraysEqual(gradient.colors, previous.colors);
  if (sameColors === false) {
    return false;
  }
  const locations = gradient.locations;
  const previousLocations = previous.locations;
  if (locations === previousLocations) {
    return true;
  }
  if (locations === undefined || previousLocations === undefined) {
    return false;
  }
  return arePropArraysEqual(locations, previousLocations);
}

export function applyStyleProps<TView extends View, Props extends object>(
  view: TView,
  props: Props | undefined,
  previousProps: Props | undefined,
  setters: ReadonlyMap<keyof Props, PropSetter<TView, Partial<Props>>>,
): void {
  if (props === previousProps) {
    return;
  }
  const nextProps: Partial<Props> = props ?? emptyStyleProps;
  let key: keyof Props;
  // A performance benchmark showed that Hermes favored scanning present keys
  // over Object.keys() allocations or checking every supported prop.
  for (key in nextProps) {
    const value = nextProps[key];
    const previousValue = previousProps?.[key];
    if (value === previousValue) {
      continue;
    }
    const isArray = Array.isArray(value);
    const wasArray = Array.isArray(previousValue);
    if (isArray && wasArray) {
      const sameArray = arePropArraysEqual(value, previousValue);
      if (sameArray) {
        continue;
      }
    }
    const setter = setters.get(key);
    if (setter === undefined) {
      continue;
    }
    setter(view, nextProps, key, previousProps);
  }

  // Apply removed style prop values next:
  if (previousProps == null) {
    return;
  }
  for (key in previousProps) {
    if (key in nextProps || previousProps[key] === undefined) {
      continue;
    }
    const setter = setters.get(key);
    if (setter === undefined) {
      continue;
    }
    setter(view, nextProps, key, previousProps);
  }
}
