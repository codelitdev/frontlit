import { getImageProps } from "next/image";
import { setImageAttributesResolver } from "@frontlit/page-builder/server";
import { isOptimizableImage } from "./image-hosts.mjs";

// Page-builder blocks render plain `<img>` with the editor's URL. Route the
// ones on allowed hosts through Next's optimizer (resized, modern formats);
// anything else keeps its original URL.
setImageAttributesResolver(({ src, alt, sizes }) => {
  if (!isOptimizableImage(src)) return null;
  const { props } = getImageProps({ src, alt, sizes: sizes ?? "100vw", fill: true });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
});
