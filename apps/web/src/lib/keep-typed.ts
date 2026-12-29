import { useEffect, type RefObject } from "react";

/**
 * What was typed or autofilled before the page finished loading never reached React: on a slow phone at the pool,
 * or when the password manager fills the form at once. Copy it into the state once, right after hydration;
 * otherwise the next render puts the empty state back in the field, or the form sends the empty state.
 */
export function useKeepTyped(ref: RefObject<HTMLInputElement | null>, setValue: (value: string) => void): void {
  useEffect(() => {
    const typed = ref.current?.value;
    if (typed) setValue(typed);
  }, [ref, setValue]);
}
