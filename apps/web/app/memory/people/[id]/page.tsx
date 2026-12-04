import React from "react";
import EntityDossierView from "@/features/memory/EntityDossierView";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function PersonDossierPage({ params }: PageProps) {
  const { id } = await params;
  return <EntityDossierView entityId={id} expectedKind="person" />;
}

