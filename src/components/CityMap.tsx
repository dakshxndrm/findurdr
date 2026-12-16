"use client";

import { useEffect, useRef } from "react";
import type { RankedDoctor } from "@/lib/ranking";

interface CityMapProps {
  doctors: RankedDoctor[];
  onSelectDoctor?: (doctor: RankedDoctor) => void;
}

function buildPopupElement(
  doc: RankedDoctor,
  onSelectDoctor?: (doctor: RankedDoctor) => void
): HTMLElement {
  const root = document.createElement("div");
  root.style.minWidth = "210px";
  root.style.fontFamily = "inherit";

  const title = document.createElement("div");
  title.style.fontWeight = "700";
  title.style.fontSize = "13px";
  title.style.color = "#0F172A";
  title.textContent = `#${doc.rankPosition} ${doc.name}`;

  const spec = document.createElement("div");
  spec.style.color = "#1D4ED8";
  spec.style.fontSize = "12px";
  spec.style.fontWeight = "600";
  spec.style.marginTop = "2px";
  spec.textContent = doc.primarySpecialty;

  const addr = document.createElement("div");
  addr.style.color = "#475569";
  addr.style.fontSize = "11px";
  addr.style.marginTop = "4px";
  addr.textContent = doc.locality || doc.address;

  const meta = document.createElement("div");
  meta.style.marginTop = "6px";
  meta.style.fontSize = "12px";
  meta.style.fontWeight = "600";
  meta.style.color = "#0F172A";
  meta.textContent =
    doc.rating > 0
      ? `★ ${doc.rating.toFixed(1)} (${doc.reviewCount}) · Score ${doc.scores.overall}/100`
      : `Score ${doc.scores.overall}/100`;

  root.append(title, spec, addr, meta);

  if (onSelectDoctor) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "View Full Dossier →";
    btn.style.marginTop = "8px";
    btn.style.width = "100%";
    btn.style.borderRadius = "8px";
    btn.style.border = "none";
    btn.style.background = "#1D4ED8";
    btn.style.color = "#FFFFFF";
    btn.style.padding = "7px 10px";
    btn.style.fontSize = "12px";
    btn.style.fontWeight = "600";
    btn.style.cursor = "pointer";
    btn.addEventListener("click", () => onSelectDoctor(doc));
    root.append(btn);
  }

  return root;
}

export function CityMap({ doctors, onSelectDoctor }: CityMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const mappedDoctors = doctors.filter(
    (d) => typeof d.latitude === "number" && typeof d.longitude === "number"
  );
  const unmappedCount = doctors.length - mappedDoctors.length;

  useEffect(() => {
    let mapInstance: import("leaflet").Map | null = null;
    let cancelled = false;

    async function initMap() {
      if (!containerRef.current) return;
      const L = (await import("leaflet")).default;
      if (cancelled || !containerRef.current) return;

      const withCoords = doctors.filter(
        (d) => typeof d.latitude === "number" && typeof d.longitude === "number"
      );
      const centerLat = withCoords[0]?.latitude ?? 25.161;
      const centerLng = withCoords[0]?.longitude ?? 75.845;

      mapInstance = L.map(containerRef.current).setView([centerLat, centerLng], 12);

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
      }).addTo(mapInstance);

      const bounds: [number, number][] = [];

      for (const doc of withCoords) {
        const lat = doc.latitude as number;
        const lng = doc.longitude as number;
        bounds.push([lat, lng]);

        const marker = L.circleMarker([lat, lng], {
          radius: doc.rankPosition === 1 ? 11 : 9,
          fillColor: doc.rankPosition === 1 ? "#1D4ED8" : "#B45309",
          color: "#FFFFFF",
          weight: 2.5,
          opacity: 1,
          fillOpacity: 0.94,
        }).addTo(mapInstance);

        marker.bindPopup(buildPopupElement(doc, onSelectDoctor));
      }

      if (bounds.length > 1) {
        mapInstance.fitBounds(bounds, { padding: [36, 36] });
      }
    }

    initMap();

    return () => {
      cancelled = true;
      if (mapInstance) {
        mapInstance.remove();
      }
    };
  }, [doctors, onSelectDoctor]);

  return (
    <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-xs text-[#475569]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
            <span className="h-3 w-3 rounded-full bg-[#1D4ED8] ring-2 ring-white" aria-hidden="true" />
            #1 Top Match
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
            <span className="h-3 w-3 rounded-full bg-[#B45309] ring-2 ring-white" aria-hidden="true" />
            Matched Specialist ({mappedDoctors.length} mapped)
          </span>
        </div>
        <span>
          Tap any pin for clinic details
          {unmappedCount > 0 ? ` · ${unmappedCount} without map coordinates` : ""}
        </span>
      </div>
      <div ref={containerRef} className="h-[460px] w-full" aria-label="Doctor locations map" />
    </div>
  );
}
