'use client';

import { createContext, useContext } from 'react';

// Null where no app provides it (a form that gets its texts as props): nothing to follow.
const FormLocaleContext = createContext<string | null>(null);

/** Tells the forms below which language the page is in, so shown errors follow a switch. */
export const FormLocaleProvider = FormLocaleContext.Provider;

export function useFormLocale(): string | null {
  return useContext(FormLocaleContext);
}
