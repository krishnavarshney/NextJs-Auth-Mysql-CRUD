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

  test("removes deleted user from local state without reloading page or re-fetching", async () => {
    setupDefaultFetch();

    render(<ProfilePage />);

    await screen.findByText("Bob User");
    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
    expect(screen.getByText("Charlie User")).toBeInTheDocument();

    const fetchCallsBeforeDelete = global.fetch.mock.calls.length;
    expect(fetchCallsBeforeDelete).toBe(2);

    const deleteButtons = screen.getAllByTitle("Delete");
    fireEvent.click(deleteButtons[1]); // Delete Bob User (id: 2)

    await waitFor(() => {
      expect(screen.queryByText("Bob User")).not.toBeInTheDocument();
    });

    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
    expect(screen.getByText("Charlie User")).toBeInTheDocument();

    // Only 1 new API call (DELETE /api/auth/2), no reload, no extra check-auth/users calls
    expect(global.fetch).toHaveBeenCalledTimes(fetchCallsBeforeDelete + 1);
    expect(global.fetch).toHaveBeenLastCalledWith("/api/auth/2", {
      method: "DELETE",
    });
    expect(mockReload).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockModalHide).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith("User Deleted");
  });

  test("clears token and redirects to /login on self-deletion without calling router.reload", async () => {
    setupDefaultFetch();

    render(<ProfilePage />);

    await screen.findByText("Alice Admin");

    const deleteButtons = screen.getAllByTitle("Delete");
    fireEvent.click(deleteButtons[0]); // Delete Alice Admin (logged-in user, id: 1)

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/login");
    });

    expect(localStorage.getItem("token")).toBeNull();
    expect(mockReload).not.toHaveBeenCalled();
    expect(screen.queryByText("Alice Admin")).not.toBeInTheDocument();
  });

  test("leaves users state untouched and logs error when delete response is not ok", async () => {
    setupDefaultFetch(() =>
      Promise.resolve({
        ok: false,
        json: () => Promise.resolve({ error: "Unable to delete user" }),
      })
    );

    render(<ProfilePage />);

    await screen.findByText("Bob User");

    const deleteButtons = screen.getAllByTitle("Delete");
    fireEvent.click(deleteButtons[1]);

    await waitFor(() => {
      expect(console.error).toHaveBeenCalledWith("Delete failed");
    });

    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
    expect(screen.getByText("Bob User")).toBeInTheDocument();
    expect(screen.getByText("Charlie User")).toBeInTheDocument();
    expect(mockReload).not.toHaveBeenCalled();
  });

  test("leaves users state untouched and logs error when fetch rejects", async () => {
    const networkError = new Error("Network failure");
    setupDefaultFetch(() => Promise.reject(networkError));

    render(<ProfilePage />);

    await screen.findByText("Bob User");

    const deleteButtons = screen.getAllByTitle("Delete");
    fireEvent.click(deleteButtons[1]);

    await waitFor(() => {
      expect(console.error).toHaveBeenCalledWith(
        "An error occurred:",
        networkError
      );
    });

    expect(screen.getByText("Bob User")).toBeInTheDocument();
    expect(mockReload).not.toHaveBeenCalled();
  });

  test("handles rapid consecutive deletions without restoring previously deleted rows", async () => {
    const resolvers = {};
    setupDefaultFetch(
      (url) =>
        new Promise((resolve) => {
          resolvers[url] = () =>
            resolve({
              ok: true,
              json: () => Promise.resolve({ message: "User deleted successfully" }),
            });
        })
    );

    render(<ProfilePage />);

    await screen.findByText("Bob User");

    const deleteButtons = screen.getAllByTitle("Delete");
    fireEvent.click(deleteButtons[1]); // Bob (id: 2)
    fireEvent.click(deleteButtons[2]); // Charlie (id: 3)

    // Resolve both requests out of order
    resolvers["/api/auth/3"]();
    resolvers["/api/auth/2"]();

    await waitFor(() => {
      expect(screen.queryByText("Bob User")).not.toBeInTheDocument();
      expect(screen.queryByText("Charlie User")).not.toBeInTheDocument();
    });

    expect(screen.getByText("Alice Admin")).toBeInTheDocument();
    expect(mockReload).not.toHaveBeenCalled();
  });
});
