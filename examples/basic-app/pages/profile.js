export default function ProfilePage(params) {
    // The router provides the value for ':id' from the URL.
    const userId = params.id;

    const element = document.createElement('main');
    element.innerHTML = `
        <nav>
            <a href="/">Home</a>
            <a href="/about">About</a>
            <a href="/user/ctrotech">View Profile</a>
        </nav>
        <h1>User Profile</h1>
        <p>You are viewing the profile for user: <code>${userId}</code>.</p>
        <p>This page is rendered dynamically from <code>/pages/profile.js</code>.</p>
    `;
    return element;
}
