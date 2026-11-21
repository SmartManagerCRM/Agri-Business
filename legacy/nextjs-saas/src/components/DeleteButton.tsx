"use client";
import { ActionForm } from "./ActionForm";
import { deleteEntityAction } from "@/app/actions/data";

export function DeleteEntity({ entity, id }: { entity: string; id: string }) {
  return (
    <ActionForm action={deleteEntityAction} submit="Delete" compact danger confirm="Delete this record? This cannot be undone.">
      <input type="hidden" name="__entity" value={entity} /><input type="hidden" name="__id" value={id} />
    </ActionForm>
  );
}
