import { useEffect } from "react";

export function useBootstrapWidgets() {
  useEffect(() => {
    Promise.all([
      import("bootstrap/js/dist/collapse"),
      import("bootstrap/js/dist/dropdown"),
      import("bootstrap/js/dist/modal"),
    ]);
  }, []);
}
