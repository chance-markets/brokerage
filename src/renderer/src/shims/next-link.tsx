/** Next's <Link>, for Brokerage's screens: moves within the app, and opens other sites in the browser. */
import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { nav } from "@/router";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string; children?: ReactNode; prefetch?: boolean; replace?: boolean; scroll?: boolean };

export default function Link({ href, onClick, children, prefetch: _p, replace, scroll, ...rest }: Props) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (/^https:\/\//.test(href)) { void window.brokerage.openExternal(href); return; }
    if (replace) nav.replace(href);
    else nav.push(href, { scroll });
  };
  return <a href={href} onClick={go} {...rest}>{children}</a>;
}
