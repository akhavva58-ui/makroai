import {
  MEAL_CATEGORY_LABELS,
  type FoodItem,
  type MealCategory,
  type MealEntry,
  type ParseMealDraft,
  type SupplementCatalogCandidate,
} from '@/types/nutrition';
import { createId } from '@/utils/macros';

export interface ConfirmedMealPayload {
  editingMealId?: string;
  title: string;
  category: MealCategory;
  items: FoodItem[];
  rawInput?: string;
  alsoSaveFavorite: boolean;
  catalogCandidatesToSave: SupplementCatalogCandidate[];
}

export interface MealEditorState {
  title: string;
  category: MealCategory;
  items: FoodItem[];
  catalogEnabledByItemId: Record<string, boolean>;
}

export function cloneFoodItem(
  item: FoodItem,
  options?: { includeAutoCatalogCandidate?: boolean }
): FoodItem {
  const includeCandidate = options?.includeAutoCatalogCandidate ?? false;
  const { autoCatalogCandidate, ...rest } = item;

  const cloned: FoodItem = {
    ...rest,
    id: item.id || createId('item'),
    macros: { ...item.macros },
  };

  if (includeCandidate && autoCatalogCandidate) {
    cloned.autoCatalogCandidate = {
      ...autoCatalogCandidate,
      macros: { ...autoCatalogCandidate.macros },
    };
  }

  return cloned;
}

export function buildCreateStateFromDraft(draft: ParseMealDraft): MealEditorState {
  const clonedItems = draft.items.map((item) =>
    cloneFoodItem(item, { includeAutoCatalogCandidate: true })
  );

  const catalogEnabledByItemId: Record<string, boolean> = {};
  for (const item of clonedItems) {
    if (item.autoCatalogCandidate) {
      catalogEnabledByItemId[item.id] = true;
    }
  }

  return {
    title: draft.title,
    category: draft.suggestedCategory,
    items: clonedItems,
    catalogEnabledByItemId,
  };
}

export function buildRevisionStateFromMeal(meal: MealEntry): MealEditorState {
  return {
    title: meal.title ?? '',
    category: meal.category,
    items: meal.items.map((item) =>
      cloneFoodItem(item, { includeAutoCatalogCandidate: false })
    ),
    catalogEnabledByItemId: {},
  };
}

export function parseMacroInput(rawVal: string): number {
  const normalized = rawVal.trim().replace(',', '.');
  if (!normalized) return 0;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

export function prepareConfirmationPayload(params: {
  mode: 'create' | 'edit';
  editingMealId?: string;
  title: string;
  category: MealCategory;
  items: readonly FoodItem[];
  rawInput?: string;
  alsoSaveFavorite: boolean;
  catalogEnabledByItemId: Record<string, boolean>;
}):
  | { ok: true; payload: ConfirmedMealPayload }
  | { ok: false; error: string } {
  const validRawItems = params.items
    .map((item) => ({
      ...item,
      name: item.name.trim(),
      amountText: item.amountText.trim() || '1 porsiyon',
    }))
    .filter((item) => item.name.length > 0);

  if (validRawItems.length === 0) {
    return { ok: false, error: 'Lütfen en az bir besin kalemi ve adı girin.' };
  }

  const catalogCandidatesToSave: SupplementCatalogCandidate[] = [];
  if (params.mode === 'create') {
    for (const item of validRawItems) {
      if (
        item.autoCatalogCandidate &&
        (params.catalogEnabledByItemId[item.id] ?? true)
      ) {
        catalogCandidatesToSave.push({
          ...item.autoCatalogCandidate,
          macros: { ...item.autoCatalogCandidate.macros },
        });
      }
    }
  }

  const cleanItems: FoodItem[] = validRawItems.map((item) =>
    cloneFoodItem(item, { includeAutoCatalogCandidate: false })
  );

  const resolvedTitle =
    params.title.trim() || cleanItems[0]?.name || MEAL_CATEGORY_LABELS[params.category];

  return {
    ok: true,
    payload: {
      ...(params.mode === 'edit' && params.editingMealId
        ? { editingMealId: params.editingMealId }
        : {}),
      title: resolvedTitle,
      category: params.category,
      items: cleanItems,
      rawInput: params.rawInput,
      alsoSaveFavorite: params.alsoSaveFavorite,
      catalogCandidatesToSave,
    },
  };
}

export function applyMealUpdateInList(
  entries: readonly MealEntry[],
  updated: MealEntry
): MealEntry[] {
  let replaced = false;
  const next = entries.map((entry) => {
    if (entry.id !== updated.id) return entry;
    replaced = true;
    return updated;
  });
  if (!replaced) {
    return [...entries];
  }
  return next.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export function removeItemFromMealItems(
  items: readonly FoodItem[],
  itemId: string
): { removedItem: FoodItem; removedIndex: number; remainingItems: FoodItem[] } | null {
  const removedIndex = items.findIndex((item) => item.id === itemId);
  if (removedIndex < 0) return null;

  const target = items[removedIndex];
  if (!target) return null;

  return {
    removedItem: cloneFoodItem(target, { includeAutoCatalogCandidate: false }),
    removedIndex,
    remainingItems: items.filter((item) => item.id !== itemId),
  };
}

export function restoreItemIntoMealItems(
  currentItems: readonly FoodItem[],
  itemToRestore: FoodItem,
  originalIndex: number
): FoodItem[] {
  if (currentItems.some((item) => item.id === itemToRestore.id)) {
    return [...currentItems];
  }

  const next = [...currentItems];
  const insertAt = Math.min(Math.max(0, originalIndex), next.length);
  next.splice(insertAt, 0, cloneFoodItem(itemToRestore, { includeAutoCatalogCandidate: false }));
  return next;
}
