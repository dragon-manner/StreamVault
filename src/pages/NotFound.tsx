import { useEffect } from "react";
import ErrorLayout from "@/components/layout/ErrorLayout";
import { apkLinkFor } from "@/lib/apkLinks";
import { PageMeta } from "@/seo/PageMeta";

const NotFound = () => {
  // A short download link mistyped on a TV (/TVAPK, /tvapk/): the download, not the 404 (lib/apkLinks)
  const download = typeof window === "undefined" ? null : apkLinkFor(window.location.pathname);
  useEffect(() => {
    if (download) window.location.replace(download);
  }, [download]);

  if (download) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black px-6 text-center text-white">
        <p className="text-lg">
          Starting the download… If it doesn't start, <a className="underline" href={download}>tap here</a>.
        </p>
      </div>
    );
  }

  return (
    <>
      <PageMeta title="404 — Page Not Found" noindex />
      <ErrorLayout
        code="404"
        title="The Missing Reel"
        description="It seems this scene didn't make the final cut. The page you are looking for has been lost in the digital void."
        imageSrc="/error-images/404.png"
      />
    </>
  );
};

export default NotFound;
