# Why I rebuilt vjsRouter: I wanted routes without leaving the HTML workflow

**Deck:** The idea came from a very practical place: I was learning and building websites on an Android phone, and even simple multi-page sites made me repeat work.

**Status:** first-person draft from the maintainer’s notes. Please review for voice and exact chronology before publication. This is a story about the motivation; it is not an Android/Termux compatibility claim for the current release.

---

I started building websites on my phone.

At first, that meant ordinary HTML, CSS, and JavaScript. I used WebCode, wrote the files, and tapped the preview button. That was how I was learning to make websites with the tools I had.

The friction showed up when a site needed more than one page. I would make another HTML file, then copy the header and navigation across so the pages looked consistent. If I wanted routes, I had to put the routing together myself or use a small library such as page.js. I kept thinking there should be a way to organize pages as files and share the common layout without making every small site start with the same repeated work.

## I tried React too

I had heard about JavaScript frameworks, especially React, and wondered if I could use one from Termux, the Android terminal environment I was already using for Node.js and a little Python. I tried React. I liked it, and I wanted to learn more.

The problem wasn’t that React was bad. The problem was what using the whole setup felt like on my phone, a Gionee F205. I had an editor open for the project, SPCK when I wanted the syntax support, Termux for installing packages and running the development server, and a browser to see the result. I often needed separate terminal sessions for installation and the server. Then I had to move between those apps to make one change and check it.

On that phone, multitasking was difficult. If I minimized an app, it might close; keeping the editor, terminal, and browser open also used more memory than the phone had to spare. I could make a React project work, but the surrounding setup got in the way of the quick, small experiments I wanted to do.

That experience shaped the question I kept coming back to: could ordinary HTML have a little more structure, without asking me to bring in a framework and its development setup for every small site?

## A first version, then a pause

I started experimenting with a file-based approach. The page would live in a folder, the folder would correspond to the route, and a shared layout could keep common pieces in one place. I wanted some of the convenience I admired in Next.js routing, but for complete HTML pages. I called the idea “Vanilla JavaScript Router,” shortened to vjsRouter.

The first version was written in JavaScript. It did the main thing I wanted and was useful in my own project, though it was rough and still had limitations. Then I wanted to use the idea in other projects and found myself rewriting pieces again. I had already built ctrovalidate, so I had at least some sense of how to package a library. I decided to publish the router to npm so I could reuse it instead of rebuilding it every time.

I later unpublished it from npm and archived the GitHub repository. For a while, I thought that was the end of it.

## Why I came back to it

Later, I built a project called LASUATOS. More people began asking me for advice about getting into web development. Some wanted to start, but didn’t have a computer yet. They were going to begin on a phone, the way I had.

That brought the original problem back into focus. A phone doesn’t make every part of web development easy, and a library can’t make a small screen or limited memory disappear. But if someone is learning HTML, CSS, and JavaScript, I didn’t want the first multi-page site to require hand-copying layouts or inventing routing before they could get on with the pages themselves.

I also learned that React could be tried from a CDN with Babel, so this isn’t a claim that React is impossible to use on a phone. I still wanted a small, direct workflow for projects where regular HTML was enough.

So I took the project up again and rebuilt it from scratch. This time the implementation is in TypeScript, and I spent more time defining the behavior, documenting what it does, and making its limits clear. The current vjsRouter is still for a specific job: organize complete HTML pages into file-based routes, compose an optional shared layout, run a local development server, and build static files.

You can start a project with:

```sh
npx vjsrouter@latest init my-site
```

That command scaffolds the starter and installs its dependencies. From there, a page such as `src/pages/about/index.html` maps to `/about/`. The browser still follows ordinary links between complete documents; the production build is static output. It is not a client-side React router, and it doesn’t provide dynamic route parameters, server rendering, API endpoints, or authentication.

## It’s not “React, but with HTML”

I love React, and I’m glad I tried it. vjsRouter isn’t an argument against frameworks. It’s for a different kind of project: a small multi-page site where ordinary HTML is enough, but repeating layouts and wiring up routes by hand is getting in the way.

There’s also an important distinction between why I started the project and what I can promise today. Building it on a phone is part of the origin story. The current release requires Node.js 22.18 or newer and npm, and I haven’t established a blanket compatibility promise for every Android device or Termux setup. If that is how you plan to use it, check your Node/npm environment before relying on it.

The idea is still the same one that began as a personal experiment: keep the pages readable, let their folders describe their URLs, and avoid adding more machinery than the site needs. If you’re starting from a phone, or just prefer working directly in HTML, I hope this gives you another workable option.

Project: https://vjsrouter.vercel.app/
Source: https://github.com/ctrotech-tutor/vjsRouter

---

## Maintainer review checklist

- Confirm that naming the Gionee F205, WebCode, SPCK, Termux, page.js, ctrovalidate, and LASUATOS is comfortable and accurate for public use.
- Confirm the order and approximate timing: original project, npm publication, unpublishing/archive, then the LASUATOS-related decision to restart. Avoid inventing exact dates.
- Confirm whether “I had to use separate terminal sessions” and the memory/app-closing description feel precise enough.
- Decide whether the last paragraph should say “I hope this gives you another workable option” or use the maintainer’s own preferred invitation.
- Keep the Android/Termux caveat unless compatibility has been deliberately tested and documented for the current supported package.
