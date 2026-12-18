import "@testing-library/jest-dom";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ProfilePage from "../pages/profile";
import { useRouter } from "next/router";

jest.mock("next/router", () => ({
  useRouter: jest.fn(),
}));

const initialUsers = [
  { id: 1, name: "Alice Admin", email: "alice@example.com" },
  { id: 2, name: "Bob User", email: "bob@example.com" },
  { id: 3, name: "Charlie User", email: "charlie@example.com" },
];

describe("ProfilePage handleDelete", () => {
  let mockPush;
  let mockReload;
  let mockModalHide;

  beforeEach(() => {
    mockPush = jest.fn();
    mockReload = jest.fn();
    mockModalHide = jest.fn();

    useRouter.mockReturnValue({
      push: mockPush,
      reload: mockReload,
    });

    localStorage.clear();
    localStorage.setItem("token", "test-jwt-token");

    window.bootstrap = {
      Modal: {
        getInstance: jest.fn(() => ({
          hide: mockModalHide,
          dispose: jest.fn(),
          _isTransitioning: false,
        })),
      },
    };

    jest.spyOn(console, "log").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete window.bootstrap;
    delete global.fetch;
  });

  function setupDefaultFetch(deleteHandler) {
    global.fetch = jest.fn((url, options) => {
      if (url === "/api/auth/check-auth") {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ user: initialUsers[0] }),
        });
      }
      if (url === "/api/auth/users") {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ users: [...initialUsers] }),
        });
      }
      if (options?.method === "DELETE" && url.startsWith("/api/auth/")) {
        return deleteHandler
          ? deleteHandler(url, options)
          : Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ message: "User deleted successfully" }),
            });
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
  }

  test("removes deleted user from local state, dismisses modal, clears token, and redirects without reloading or re-fetching", async () => {
    setupDefaultFetch();

    render(<ProfilePage />);

    await screen.findByText("Alice Admin");
    expect(screen.getByText("Bob User")).toBeInTheDocument();
    expect(screen.getByText("Charlie User")).toBeInTheDocument();

    const fetchCallsBeforeDelete = global.fetch.mock.calls.length;
    expect(fetchCallsBeforeDelete).toBe(2);

    // Ownership checks only render the Delete button for the logged-in user (Alice, id: 1)
    const deleteButtons = screen.getAllByTitle("Delete");
    expect(deleteButtons).toHaveLength(1);
    fireEvent.click(deleteButtons[0]);

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/login");
    });

    expect(screen.queryByText("Alice Admin")).not.toBeInTheDocument();
    expect(screen.getByText("Bob User")).toBeInTheDocument();
    expect(screen.getByText("Charlie User")).toBeInTheDocument();

    // Only 1 new API call (DELETE /api/auth/1 with Bearer token), no reload, no extra check-auth/users calls
    expect(global.fetch).toHaveBeenCalledTimes(fetchCallsBeforeDelete + 1);
    expect(global.fetch).toHaveBeenLastCalledWith("/api/auth/1", {
      method: "DELETE",
      headers: {
        Authorization: "Bearer test-jwt-token",
      },
    });
    expect(localStorage.getItem("token")).toBeNull();
    expect(mockReload).not.toHaveBeenCalled();
    expect(mockModalHide).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith("User Deleted");
  });

  test("disposes transitioning modal and cleans up body styles during self-deletion", async () => {
    const mockDispose = jest.fn();
    window.bootstrap = {
      Modal: {
        getInstance: jest.fn(() => ({
          hide: mockModalHide,
          dispose: mockDispose,
          _isTransitioning: true,
        })),
      },
    };
    document.body.classList.add("modal-open");
    document.body.style.overflow = "hidden";
    document.body.style.paddingRight = "15px";

    setupDefaultFetch();
    render(<ProfilePage />);

    await screen.findByText("Alice Admin");
    fireEvent.click(screen.getByTitle("Delete"));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/login");
    });

    expect(mockDispose).toHaveBeenCalledTimes(1);
    expect(mockModalHide).not.toHaveBeenCalled();
    expect(document.body.classList.contains("modal-open")).toBe(false);
    expect(document.body.style.overflow).toBe("");
    expect(document.body.style.paddingRight).toBe("");
    expect(localStorage.getItem("token")).toBeNull();
    expect(mockReload).not.toHaveBeenCalled();
  });

  test("leaves users state untouched and logs error when delete response is not ok", async () => {
    setupDefaultFetch(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ error: "Unable to delete user" }),
      })
    );

    render(<ProfilePage />);

    await screen.findByText("Alice Admin");

    fireEvent.click(screen.getByTitle("Delete"));

    await waitFor(() => {
      expect(console.error).toHaveBeenCalledWith("Delete failed");
    });

    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
    expect(screen.getByText("Bob User")).toBeInTheDocument();
    expect(screen.getByText("Charlie User")).toBeInTheDocument();
    expect(localStorage.getItem("token")).toBe("test-jwt-token");
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReload).not.toHaveBeenCalled();
  });

  test("leaves users state untouched and logs error when fetch rejects", async () => {
    const networkError = new Error("Network failure");
    setupDefaultFetch(() => Promise.reject(networkError));

    render(<ProfilePage />);

    await screen.findByText("Alice Admin");

    fireEvent.click(screen.getByTitle("Delete"));

    await waitFor(() => {
      expect(console.error).toHaveBeenCalledWith(
        "An error occurred:",
        networkError
      );
    });

    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
    expect(localStorage.getItem("token")).toBe("test-jwt-token");
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReload).not.toHaveBeenCalled();
  });

  test("redirects to /login on 401 and logs forbidden on 403 without mutating users state", async () => {
    setupDefaultFetch(() =>
      Promise.resolve({
        ok: false,
        status: 403,
        json: () => Promise.resolve({ error: "Forbidden" }),
      })
    );

    const { unmount } = render(<ProfilePage />);
    await screen.findByText("Alice Admin");

    fireEvent.click(screen.getByTitle("Delete"));

    await waitFor(() => {
      expect(console.error).toHaveBeenCalledWith(
        "Forbidden: cannot delete another user"
      );
    });
    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReload).not.toHaveBeenCalled();
    unmount();

    setupDefaultFetch(() =>
      Promise.resolve({
        ok: false,
        status: 401,
        json: () => Promise.resolve({ error: "Unauthorized" }),
      })
    );

    render(<ProfilePage />);
    await screen.findByText("Alice Admin");

    fireEvent.click(screen.getByTitle("Delete"));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/login");
    });
    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
    expect(mockReload).not.toHaveBeenCalled();
  });
});
