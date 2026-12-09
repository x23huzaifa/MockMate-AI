/**
 * Frame for the simple pages (auth forms + info pages): header, page
 * content, thin footer. `center` vertically centres a form card.
 */
import type { ReactNode } from "react";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";

export default function PublicPage({ children, center = false }: { children: ReactNode; center?: boolean }) {
  return (
    <div className="mm-page">
      <SiteHeader />
      <main className={center ? "mm-main mm-main-center" : "mm-main"}>{children}</main>
      <SiteFooter />
    </div>
  );
}
