export default function UserProfilePage(params) {
    // The router automatically provides the value for '[id]' in the params object.
    const userId = params.id;

    const element = document.createElement('main');
    element.innerHTML = `
        <h1>User Profile</h1>
        <p>Currently viewing the profile for user: <strong>${userId}</strong>.</p>
        <p>This page is rendered from <code>/pages/users/[id].js</code>.</p>
        <nav>
            <a href="/">Go back home</a>
        </nav>
    `;
    return element;
}
