/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { MODEL_BRANDS, modelBrand } from "@node/lib/model-brand";
import { Mark } from "./brand";
import { asset } from "@node/lib/config";

/** Canonical local marks, shared with the Ensemble Hub; never an invented vendor identity. */
/** `tinted`: take the colour around it (an agent's own colour) instead of the text colour. */
export function ModelLogo({ model, provider, size = 18, decorative = false, tinted = false }: { model?: string | null; provider?: string | null; size?: number; decorative?: boolean; tinted?: boolean }) {
  const brand = modelBrand(model, provider);
  if (!brand) return <span data-model-brand="ensemble" {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": "Ensemble Node" })} className="inline-flex shrink-0"><Mark size={size} /></span>;
  const image = `url("${asset(`/providers/${brand}.svg`)}")`;
  return <span data-model-brand={brand} {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": MODEL_BRANDS[brand] })}
    className={`inline-block shrink-0 align-middle ${tinted ? "" : "text-ink"}`}
    style={{ width: size, height: size, backgroundColor: "currentColor", maskImage: image, WebkitMaskImage: image, maskSize: "contain", WebkitMaskSize: "contain", maskPosition: "center", WebkitMaskPosition: "center", maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat" }} />;
}
