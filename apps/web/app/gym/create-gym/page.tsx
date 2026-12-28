"use client";

import { appNotify } from "@/components/ui/ConfirmDialog";

import { useState, useEffect, useLayoutEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { CACHE_TTLS, getCacheEntry, setCacheEntry } from "@/lib/clientCache";
import { submitWithOfflineFallback } from "@/lib/offlineSyncQueue";

function CreateGymInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get("id");

  const [name, setName] = useState("");
  const [categories, setCategories] = useState<Record<string, string[]>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expandedCat, setExpandedCat] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [customEquipment, setCustomEquipment] = useState<
    { name: string; category: string }[]
  >([]);
  const [newCustomName, setNewCustomName] = useState("");
  const [newCustomCategory, setNewCustomCategory] = useState("Chest");

  const applyInventoryData = (data: any) => {
    if (data.categories) setCategories(data.categories);
    if (id && Array.isArray(data.userGyms)) {
      const userGym = data.userGyms.find((g: any) => g._id === id);
      if (userGym) {
        setName(userGym.name || "");
        setSelected(new Set(userGym.selectedPreSeeded || []));
        if (userGym.customEquipment) setCustomEquipment(userGym.customEquipment);
      }
    }
  };

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    const cached = getCacheEntry<any>("gym:inventory");
    if (cached?.data) {
      applyInventoryData(cached.data);
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const cached = getCacheEntry<any>("gym:inventory");
    if (cached?.isFresh) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setLoading(false);
      return;
    }

    fetch("/api/gym/inventory")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        applyInventoryData(data);
        setCacheEntry("gym:inventory", data, {
          ...CACHE_TTLS.gym,
          tags: ["gym", "vitals"],
        });
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [id]);

  const toggleSelect = (item: string) => {
    const next = new Set(selected);
    if (next.has(item)) next.delete(item);
    else next.add(item);
    setSelected(next);
  };

  const toggleCategory = (cat: string) => {
    const next = new Set(expandedCat);
    if (next.has(cat)) next.delete(cat);
    else next.add(cat);
    setExpandedCat(next);
  };

  const selectAllInCategory = (cat: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const items = categories[cat] || [];
    const next = new Set(selected);
    const allSelected = items.every((i) => next.has(i));
    if (allSelected) items.forEach((i) => next.delete(i));
    else items.forEach((i) => next.add(i));
    setSelected(next);
  };

  const handleCreate = async () => {
    if (!name.trim()) return appNotify({ title: "Gym name required", tone: "error" });
    setSaving(true);
    try {
      const url = id ? `/api/gym/inventory/${id}` : "/api/gym/inventory";
      const method = id ? "PATCH" : "POST";
      const payload = {
        name: name.trim(),
        selectedPreSeeded: Array.from(selected),
        customEquipment,
      };

      const res = await submitWithOfflineFallback({
        domain: "gym",
        endpoint: url,
        method,
        body: payload,
        invalidateTags: ["gym", "vitals"],
      });

      if (res.ok) {
        const cachedInv = getCacheEntry<any>("gym:inventory")?.data || {};
        const prevGyms: any[] = Array.isArray(cachedInv.userGyms) ? cachedInv.userGyms : [];
        const savedGym = res.data?._id
          ? res.data
          : { _id: id || `offline_gym_${Date.now()}`, ...payload };
        const nextGyms = id
          ? prevGyms.map((g) => (g._id === id ? savedGym : g))
          : [savedGym, ...prevGyms];
        setCacheEntry(
          "gym:inventory",
          { ...cachedInv, userGyms: nextGyms },
          { ...CACHE_TTLS.gym, tags: ["gym", "vitals"] }
        );
        router.push("/vitals?view=gym");
      } else {
        appNotify({ title: "Couldn't save gym", message: res.error || "Please try again.", tone: "error" });
      }
    } finally {
      setSaving(false);
    }
  };

  const getCategoryCount = (cat: string) =>
    (categories[cat] || []).filter((i) => selected.has(i)).length;

  return (
    <div className="h-full flex flex-col bg-[#111113] text-[#F7F5F0] animate-in fade-in duration-300 w-full font-sans">
      {/* Header */}
      <div className="flex items-center justify-between px-6 md:px-10 pt-6 pb-5 border-b border-[#23242A]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.push("/vitals?view=gym")}
            className="flex items-center justify-center w-9 h-9 rounded-full bg-[#17171A] border border-[#23242A] hover:bg-[#23242A] transition-colors cursor-pointer"
          >
            <ArrowLeft size={16} className="text-[#C5C2BA]" />
          </button>
          <h1 className="text-xl font-bold tracking-tight text-[#F7F5F0]">
            {id ? "Edit Gym" : "Create Gym"}
          </h1>
        </div>

        <button
          type="button"
          onClick={handleCreate}
          disabled={saving}
          className="px-5 py-2 bg-[#D98B2B] hover:bg-[#EAA13F] rounded-full text-xs font-semibold text-[#111113] transition-colors disabled:opacity-50 cursor-pointer"
        >
          {saving ? "Saving..." : "Save"}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-6 md:px-10 py-8 custom-h-scrollbar">
        <div className="max-w-4xl mx-auto space-y-8">
          {/* Gym Name */}
          <div>
            <div className="text-xs font-medium text-[#85827A] mb-2">Gym Name</div>
            <input
              placeholder="e.g. Home Gym, Gold's Gym"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-[#17171A] border border-[#23242A] text-[#F7F5F0] px-4 py-3 rounded-xl text-sm font-medium focus:outline-none focus:border-[#D98B2B] transition-colors placeholder:text-[#66635B]"
            />
          </div>

          {/* Custom Equipment Adder */}
          <div className="pt-6 border-t border-[#23242A]">
            <div className="text-xs font-medium text-[#85827A] mb-3">
              Custom Equipment
            </div>

            <div className="bg-[#17171A] border border-[#23242A] rounded-2xl p-5 space-y-4">
              <input
                placeholder="e.g. Safety Squat Bar"
                value={newCustomName}
                onChange={(e) => setNewCustomName(e.target.value)}
                className="w-full bg-[#111113] border border-[#23242A] text-[#F7F5F0] px-4 py-2.5 rounded-xl text-xs focus:outline-none focus:border-[#D98B2B] placeholder:text-[#66635B]"
              />

              <div className="flex flex-wrap items-center gap-2">
                {["Chest", "Back", "Legs", "Arms", "Shoulders", "Core", "Cardio"].map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setNewCustomCategory(cat)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                        newCustomCategory === cat
                          ? "bg-[#D98B2B]/15 border-[#D98B2B] text-[#ffb86c]"
                          : "bg-[#111113] border-[#23242A] text-[#85827A] hover:text-[#F7F5F0]"
                      }`}
                    >
                      {cat}
                    </button>
                  )
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (newCustomName.trim()) {
                    setCustomEquipment([
                      ...customEquipment,
                      { name: newCustomName.trim(), category: newCustomCategory },
                    ]);
                    setNewCustomName("");
                  }
                }}
                className="w-full py-2.5 rounded-xl bg-[#111113] border border-[#23242A] hover:border-[#D98B2B]/40 text-xs font-semibold text-[#D98B2B] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus size={14} />
                <span>Add Equipment</span>
              </button>
            </div>

            {customEquipment.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {customEquipment.map((eq, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-2 bg-[#D98B2B]/10 border border-[#D98B2B]/30 rounded-xl px-3 py-1.5"
                  >
                    <span className="text-xs font-medium text-[#ffb86c]">
                      {eq.name}{" "}
                      <span className="text-[#85827A]">({eq.category})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCustomEquipment(customEquipment.filter((_, idx) => idx !== i))
                      }
                      className="text-[#85827A] hover:text-rose-400 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Pre-Seeded Equipment */}
          <div>
            <div className="text-xs font-medium text-[#85827A] mb-3">
              Equipment ({selected.size} selected)
            </div>

            {loading ? (
              <div className="flex justify-center py-10">
                <div className="w-7 h-7 rounded-full border-2 border-[#D98B2B] border-t-transparent animate-spin" />
              </div>
            ) : (
              <div className="space-y-3">
                {Object.entries(categories).map(([cat, items]) => {
                  const isExpanded = expandedCat.has(cat);
                  const count = getCategoryCount(cat);
                  const allSelected = items.every((i) => selected.has(i));

                  return (
                    <div
                      key={cat}
                      className="bg-[#17171A] border border-[#23242A] rounded-2xl overflow-hidden"
                    >
                      <div
                        onClick={() => toggleCategory(cat)}
                        className="px-5 py-4 flex items-center justify-between cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5">
                          <h3 className="text-sm font-semibold text-[#F7F5F0]">{cat}</h3>
                          {count > 0 && (
                            <span className="bg-[#D98B2B]/15 text-[#ffb86c] px-2 py-0.5 rounded-md text-[11px] font-mono">
                              {count}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={(e) => selectAllInCategory(cat, e)}
                            className="px-2.5 py-1 rounded-lg bg-[#111113] hover:bg-[#23242A] text-[11px] text-[#85827A] hover:text-[#F7F5F0] border border-[#23242A] cursor-pointer"
                          >
                            {allSelected ? "None" : "All"}
                          </button>
                          {isExpanded ? (
                            <ChevronUp size={16} className="text-[#85827A]" />
                          ) : (
                            <ChevronDown size={16} className="text-[#85827A]" />
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="px-5 pb-4 pt-1 border-t border-[#23242A]">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-3">
                            {items.map((item, idx) => {
                              const isSel = selected.has(item);
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => toggleSelect(item)}
                                  className={`flex items-center justify-between p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                                    isSel
                                      ? "bg-[#D98B2B]/10 border-[#D98B2B]/40 text-[#ffb86c]"
                                      : "bg-[#111113] border-[#23242A] text-[#C5C2BA] hover:border-[#32343D]"
                                  }`}
                                >
                                  <span className="text-xs font-medium truncate pr-2">
                                    {item}
                                  </span>
                                  {isSel && (
                                    <Check size={14} className="text-[#D98B2B] shrink-0" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CreateGymPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[#85827A]">Loading...</div>}>
      <CreateGymInner />
    </Suspense>
  );
}
