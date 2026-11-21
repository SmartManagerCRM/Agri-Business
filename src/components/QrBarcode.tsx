"use client";
import { useEffect, useRef } from "react";
import JsBarcode from "jsbarcode";

export function Barcode({ value, height = 28 }: { value: string; height?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => { if (ref.current) try { JsBarcode(ref.current, value, { format: "CODE128", height, displayValue: false, margin: 0, width: 1.4 }); } catch { /* ignore */ } }, [value, height]);
  return <svg ref={ref} className="w-full" />;
}
