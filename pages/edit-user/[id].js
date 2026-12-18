import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/router";

export default function EditUserPage() {
  const router = useRouter();
  const { id } = router.query;
  const [user, setUser] = useState({ name: "", email: "" });
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMatch, setPasswordMatch] = useState(true);
  const [apiResponse, setApiResponse] = useState(null);

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!token) {
      router.push("/login");
      return;
    }

    // Fetch the user data based on the ID from the query parameter
    const fetchUserData = async () => {
      try {
        const response = await fetch(`/api/auth/${id}`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (response.status === 401) {
          localStorage.removeItem("token");
          router.push("/login");
          return;
        }
        if (response.status === 403) {
          router.push("/profile");
          return;
        }

        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          setApiResponse(data.error || "Unable to load user");
          return;
        }

        if (data.user) {
          setUser(data.user);
        }
      } catch (error) {
        console.error("An error occurred:", error);
      }
    };

    if (id) {
      fetchUserData();
    }
  }, [id]);

  const handleFormSubmit = async (event) => {
    event.preventDefault();

    const token = localStorage.getItem("token");
    if (!token) {
      router.push("/login");
      return;
    }
    
    // Check if the password and confirm password match
    if (password !== confirmPassword) {
      setPasswordMatch(false);
      setApiResponse("Passwords do not match");
      return;
    }
    
    // Retrieve the updated user data from the form fields
    const formData = new FormData(event.target);
    const updatedUser = {
      name: formData.get("name"),
      email: formData.get("email"),
      password: formData.get("password"),
      confirmPassword: formData.get("confirmPassword"),
      // other fields...
    };

    try {
      // Send the updated user data to the server for processing
      const response = await fetch(`/api/auth/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(updatedUser),
      });

      if (response.status === 401) {
        localStorage.removeItem("token");
        router.push("/login");
        return;
      }
      if (response.status === 403) {
        router.push("/profile");
        return;
      }

      if (response.ok) {
        console.log("User updated successfully");
        alert("User updated successfully");
        router.push("/profile"); // Redirect to the profile page or any other page
      } else {
        const data = await response.json().catch(() => ({}));
        setApiResponse(data.error || "Update failed");
        console.error("Update failed");
      }
    } catch (error) {
      console.error("An error occurred:", error);
    }
  };

  if (!user) {
    return <p>Loading user...</p>;
  }

  return (
    <div className="container">
      {apiResponse && (
          <div className="alert alert-primary" role="alert">
            {apiResponse}
          </div>
        )}
        <div className="d-flex justify-content-center">
          <div className="card w-50 bg-transparent">
            <div className="card-body">
              <h2 className="card-title">Update Profile</h2><br/>
              <form onSubmit={handleFormSubmit} className="was-validated">
                <div className="mb-3">
                  <input
                    type="text"
                    className="form-control bg-transparent text-white"
                    id="name"
                    name="name"
                    placeholder="Enter your name"
                    value={user.name}
                    onChange={(e) => setUser({ ...user, name: e.target.value })}
                    required
                  />
                  <div className="invalid-feedback">{}</div>
                </div>
                <div className="mb-3">
                  <input
                    type="email"
                    className="form-control bg-transparent text-white"
                    id="email"
                    name="email"
                    placeholder="Email"
                    value={user.email}
                    onChange={(e) => setUser({ ...user, email: e.target.value })}
                    disabled
                  />
                  <div className="invalid-feedback">{}</div>
                </div>
                <div className="mb-3">
                  <input
                    type="password"
                    className="form-control bg-transparent text-white"
                    id="password"
                    name="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Update Password"
                    required
                  />
                  <div className="invalid-feedback">{}</div>
                </div>
                <div className="mb-3">
                  <input
                    type="password"
                    className="form-control bg-transparent text-white"
                    id="confirmPassword"
                    name="confirmPassword"
                    placeholder="Confirm Password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                  <div className="invalid-feedback">{!passwordMatch && <p>Passwords do not match</p>}</div>
                </div>
                <div className="d-flex gap-2">
                  <button className="btn btn-primary" type="submit">
                    Update
                  </button>
                  <button className="btn btn-dark" type="button">
                    <Link href='/profile'>Cancel</Link>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
  );
}