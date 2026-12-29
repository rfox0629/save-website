import { useEffect } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";

/**
 * Drops a field's message as soon as its answer changes. These forms check a
 * step only when the ministry presses Next, so without this the message stays
 * under an answer that has already been given.
 */
export function useClearErrorOnChange<T extends FieldValues>(
  form: UseFormReturn<T>,
) {
  useEffect(() => {
    const subscription = form.watch((_values, { name }) => {
      if (name && form.getFieldState(name).error) {
        form.clearErrors(name);
      }
    });

    return () => subscription.unsubscribe();
  }, [form]);
}
