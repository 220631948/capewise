Claude Code Visual Bible
A step-by-step guide to creating and publishing websites and 
mobile apps with AI
Mark J. Price


Claude Code Visual Bible
Copyright © 2026 Packt Publishing
All rights reserved. No part of this book may be reproduced, stored in a retrieval system, or transmitted 
in any form or by any means, without the prior written permission of the publisher, except in the case 
of brief quotations embedded in critical articles or reviews.
Every effort has been made in the preparation of this book to ensure the accuracy of the information 
presented. However, the information contained in this book is sold without warranty, either express 
or implied. Neither the author, nor Packt Publishing or its dealers and distributors, will be held liable 
for any damages caused or alleged to have been caused directly or indirectly by this book.
Packt Publishing has endeavored to provide trademark information about all of the companies and 
products mentioned in this book by the appropriate use of capitals. However, Packt Publishing cannot 
guarantee the accuracy of this information.
Portfolio Director: Ashwin Nair
Relationship Lead: Nitin Nainani
Project Manager: Ruvika Rao
Content Engineer: Hayden Edwards
Technical Editor: Arjun Varma
Copy Editor: Hayden Edwards
Production Designer: Ajay Patule
Growth Lead: Sayantani Saha
First published: October 2026
Production reference: 1091026
Published by Packt Publishing Ltd.
Grosvenor House
11 St Paul’s Square
Birmingham 
B3 1RB, UK.
ISBN 978-1-80865-367-4
www.packtpub.com

Contributors
About the author
Mark J. Price helps beginners and everyday knowledge workers get real, practical value out of AI tools 
like ChatGPT, Claude, Copilot, Siri AI, and Gemini. Based in Brighton, England, he brings two decades 
of experience as a technical author, including ten editions of a bestselling C# and .NET series for Packt, 
to making AI approachable for readers with no technical background. A former maths teacher and 
Microsoft Certified Trainer, he comes from a family of teachers and now chats with readers in Packt’s 
Discord.
Thank you to all my readers. Your support means I get to write these books and celebrate 
your successes. Special thanks to the readers who give me actionable feedback via my 
GitHub repository and email, and interact with me and the book communities on Discord. 
You help make my books even better with every edition. 

Get in touch
Feedback from our readers is always welcome.
General feedback: If you have questions about any aspect of this book or have any general feedback, 
please email us at customercare@packt.com and mention the book’s title in the subject of your message.
Errata: Although we have taken every care to ensure the accuracy of our content, mistakes do happen. 
If you have found a mistake in this book, we would be grateful if you reported this to us. Please visit 
http://www.packt.com/submit-errata, click Submit Errata, and fill in the form.
Piracy: If you come across any illegal copies of our works in any form on the internet, we would be 
grateful if you would provide us with the location address or website name. Please contact us at copyright@
packt.com with a link to the material.
If you are interested in becoming an author: If there is a topic that you have expertise in and you are 
interested in either writing or contributing to a book, please visit http://authors.packt.com/.

Free benefits with your book
This book comes with free benefits to support your learning. Activate them now for instant access (see 
the “How to Unlock” section for instructions).
Here’s a quick overview of what you can instantly unlock with your purchase: 


How to Unlock
Scan the QR code (or go to packtpub.com/unlock). Search for this book by name, confirm the edition, 
and then follow the steps on the page.
Note: Keep your invoice handy. Purchases made directly from Packt don’t require one

Table of Contents
Introduction   1
Why you picked up this volume  ................................................................................................... 1
Who this book is for  ................................................................................................................... 2
A flesh-and-blood author writing for a respected publisher  .........................................................  2
How this volume is structured  .................................................................................................... 4
How to read the three books  ......................................................................................................  5
Get the sample files  ...................................................................................................................  5
A note about the figures in this book ...........................................................................................  6
How this book handles a fast-changing Claude Code  ...................................................................  6
Key terms to help you follow along  .............................................................................................. 7
What prerequisites do you need?  ................................................................................................ 9
Book 1: Build Tools with Claude Code   11
Chapter 1.1 Understand What Claude Code Does  ....................................................................... 12
Chapter 1.2 Set Up Your Builder Workspace  ............................................................................... 18
Chapter 1.3 Find Your Way Around the Terminal  ........................................................................ 21
Chapter 1.4 Complete Your First Claude Code Project  ................................................................. 27
Chapter 1.5 Recognize the Pieces of Software  ............................................................................  31
Chapter 1.6 Turn an Idea into a Build Brief  ................................................................................ 34
Chapter 1.7 Give Claude Instructions It Can Use, Then Plan Before It Edits  .................................. 40
Chapter 1.8 Give the Project a Memory  ...................................................................................... 45
Chapter 1.9 Review Changes and Save Checkpoints with Git  ....................................................... 48
Chapter 1.10 Debug and Test One Cause at a Time  ...................................................................... 54
Chapter 1.11 Protect Secrets and Question Generated Code  ........................................................ 58
Chapter 1.12 Project – Build a Tool You Would Use  ..................................................................... 62
Book 2: Build and Publish Websites   69
Chapter 2.1 Plan the Website and Its Visitors  ............................................................................. 70
Chapter 2.2 Create the Website Project and Structure the Home Page with HTML ........................ 75
Chapter 2.3 Create a Visual System with CSS  .............................................................................. 80
Chapter 2.4 Lay Out Sections with Flexbox and Grid ................................................................... 85

Table of Contentsviii
Chapter 2.5 Make the Design Responsive  ................................................................................... 89
Chapter 2.6 Add Navigation and Multiple Pages  ......................................................................... 92
Chapter 2.7 Add Images, Icons, and Polished Sections  ................................................................ 94
Chapter 2.8 Add Behavior with JavaScript  .................................................................................. 97
Chapter 2.9 Build and Validate a Contact Form  ......................................................................... 100
Chapter 2.10 Audit Accessibility, Speed, and Search Metadata  ..................................................  104
Chapter 2.11 Publish the Website and Update It Safely  .............................................................  107
Chapter 2.12 Project – Build and Publish a Website You Would Use  ...........................................  114
Book 3: Build and Ship Mobile Apps   121
Chapter 3.1 Define a Mobile App’s Features  .............................................................................. 122
Chapter 3.2 Create and Run an Expo App  ................................................................................. 126
Chapter 3.3 Understand the Mobile Project  .............................................................................. 131
Chapter 3.4 Build Screens from Components and Styles  ........................................................... 134
Chapter 3.5 Move Between Screens with Expo Router  ..............................................................  139
Chapter 3.6 Make the App Respond with Props and State  .......................................................... 142
Chapter 3.7 Capture and Validate Form Input  ..........................................................................  146
Chapter 3.8 Create, Read, Update, and Delete Habits  ................................................................ 148
Chapter 3.9 Keep Data Between Sessions  .................................................................................  151
Chapter 3.10 Add Reminders and Sharing  ................................................................................ 154
Chapter 3.11 Test on Real Devices and Repair Problems  ........................................................... 157
Chapter 3.12 Prepare the App for Release  ................................................................................ 160
Chapter 3.13 Build, Beta Test, and Submit  ................................................................................ 162
Chapter 3.14 Project – Build and Ship a Mobile App You Would Use ...........................................  165
Epilogue   171
Where this book ends and your work continues  ....................................................................... 171
Run the loop again, on your own idea  ...................................................................................... 171
What stays true as Claude Code changes  .................................................................................. 172
Why you should spend your next US$20 on a second AI  ............................................................ 172
Adding a third AI coding assistant  ........................................................................................... 174
Bonus books available online  .................................................................................................. 174
What to do if you want to “go pro” ............................................................................................  175
A last word  ............................................................................................................................. 175

Introduction
Welcome to Claude Code Visual Bible!
In this introduction, you will learn:
• Why you picked up this volume
• Who this book is for
• A flesh-and-blood author writing for a respected publisher
• How this volume is structured
• How to read the three books
• Get the sample files
• A note about the figures in this book
• How this book handles a fast-changing Claude Code
• Key terms to help you follow along
• What prerequisites do you need?
Why you picked up this volume
By now, you’ve probably used Claude, ChatGPT, or another AI for something. Maybe you’ve asked it a 
few questions, had it rewrite an email, or turned to it when you got stuck on an idea. If you’ve already 
read my companion book, Claude Visual Bible, you’ve gone further: you’ve used Claude to research a 
topic, draft and edit documents, analyze a spreadsheet, or automate a procedure you used to do by 
hand using a scheduled task or reusable skill.
Either way, you’ve probably still only used Claude through conversation, typing a request and reading 
back an answer. You haven’t yet used it to build something interactive that you can publish or ship: a 
website visitors can open, or a mobile app someone can install on their phone.
Closing the gap between using Claude Chat or Claude Cowork to improve your work and personal life, 
and using Claude Code to build websites and mobile apps, is why I wrote this volume. You do not need 
a technical background to close the gap. You need a clear path from your website and mobile app ideas 
to confident, professional building, without having to learn the nitty-gritty details of programming 
languages like JavaScript, Swift, or Kotlin. Claude Code can handle that code while you manage the 
high-level goals.
Most guides to Claude Code go too far into explaining all the technical underpinnings because they are 
written by people who love those details. Some try to cover little bits of everything, in one slim volume, 
so each subject gets miserly treatment. Others cover one big project end-to-end, but it is rarely what 
you want to learn how to build.
None of these approaches match how people successfully build websites and mobile apps with AI. 
Here’s the path that works, one step at a time: design the website or app, produce a checked piece of 
work, iteratively build the features, then publish the website publicly or deploy the mobile app to an 
app store for others to download and enjoy.

Who this book is for2
Claude Code Visual Bible is different because it follows that better path, one step at a time:
Introduction Figure 1: Better path to building websites and mobile apps with AI
Each chapter has practical hands-on tasks that come with one or more prompts you can copy straight 
into Claude Code. You’re not left to guess how to phrase a request or peer at tiny text in a poorly cropped 
screenshot. You get a working prompt as a starting point, then a clear explanation of which parts to 
tweak for your own website or mobile app, your own job, and your own goals.
Who this book is for
This book is for you if you have the curiosity to build your own mobile apps and websites, and the 
everyday computer skills most people already have, such as using a web browser, installing an app, 
and working with documents, spreadsheets, and images.
You will get the most from this book if you recognize yourself in one or more of these situations:
• You want to progress from casual Claude Chat and professional Claude Cowork use to building 
useful websites and mobile apps with Claude Code
• You want to build a habit of checking AI output instead of trusting it automatically
• You want to use source code control to provide an “undo” after Claude Code makes changes to 
your project files
• You are looking for a path from knowledge work with Claude to building a completed interactive 
app or website
• You are a novice developer who already knows a little HTML, CSS, or JavaScript, or has dabbled 
with mobile app development
A flesh-and-blood author writing for a respected publisher
I am a living, breathing human based in Brighton, on England’s south coast. Close enough to London 
for exciting cultural weekends, breezy enough to survive the increasingly sweltering British summers.

A flesh-and-blood author writing for a respected publisher 3
I’ve written more than 20 programming titles for my publisher Packt since 2016, including ten editions 
of my best-selling C# and .NET book. I update it every year in November and I plan to do frequent 
updates for Claude Code Visual Bible too since Claude Code is improving so rapidly.
Teaching is in my blood. My mother was a maths teacher, my sister a primary school teacher, my 
grandfather taught at the Royal Military Academy Sandhurst, and teaching and military careers run 
through my uncles and cousins too. I taught GCSE and A-Level maths in two London secondary schools, 
and I hold a Computer Science BSc (Hons) from the University of Bristol.
That mix, maths teacher and software developer, turns out to be exactly what a beginner’s book about 
an AI coding assistant needs. Teaching maths to teenagers taught me how to break an intimidating idea 
into the smallest step that still makes sense, and how to spot the exact place a student gets stuck before 
they even ask. Software development taught me precise problem-solving: to test whether something 
actually works rather than assume it does, and to write instructions a computer, or a nervous beginner, 
can follow without guessing. Put those together and you get a guide that walks you from confusion to 
confidence one checked step at a time, the way a good maths teacher walks you from “I don’t get it” to 
“oh, that’s actually simple.”
Introduction Figure 2: Me and my background
There’s another reason my software developer background matters here, beyond teaching precision: 
programmers are the canary in the coal mine for what AI does to a profession. I’ve spent the last few years 
watching AI move from autocomplete to something that can draft, test, and ship working code. That’s a 
transition I lived through in my own daily work, which is exactly why I can show you, concretely, what 
to watch for as the same pattern reaches and transforms your profession.
Writing books for a decade took my face-to-face classroom teaching instinct further: it’s how I now 
reach far more people, in far more places, than any classroom could, and I love hearing from readers 
all over the world. It’s my way of making a dent in the universe, as Steve Jobs mused he wanted to do.

How this volume is structured4
My involvement didn’t end when I delivered the final drafts to my publisher. I am active in Packt’s 
Discord channels, where you can chat with me and other readers about my books and share tips and 
tricks on how to get the most out of AI.
You can learn more about me and confirm my credentials at the following links:
• GitHub repositories: https://github.com/markjprice/
• LinkedIn: https://www.linkedin.com/in/markjamesprice/
• Amazon: https://www.amazon.com/stores/Mark-J.-Price/author/B071DW3QGN
• Packt: https://subscription.packtpub.com/search?query=mark+j.+price
• Discord channel: https://discord.com/channels/963343534323269662/1546416952715776030
How this volume is structured
This single volume contains three books. Each one covers a stage of that path:
Introduction Figure 3: Three books, one destination: building solutions
The following table explains what you will learn in each of the three books:
Book title What you will learn
Book 1 – Build Tools 
with Claude Code
Set up a safe workspace in VS Code, turn an idea into a build brief, give Claude Code 
instructions it can act on, review its plans and changes, save checkpoints with Git, 
and debug one problem at a time. You finish by building a small command-line tool.
Book 2 – Build and 
Publish Websites
Structure a page with HTML, design it with CSS, make it responsive, add navigation 
and behavior with JavaScript, build a working contact form, check accessibility and 
speed, and publish the site so anyone can visit it.
Book 3 – Build and 
Ship Mobile Apps
Build an iOS and Android app with React Native and Expo: create screens and 
navigation, capture and store data on the device, add reminders and sharing, test it 
on a real phone, and prepare it for beta testing and app-store submission.
Introduction Table 1
Each of the three books in this volume contains a series of concise chapters and ends with a practical 
hands-on project, so you finish every book holding a completed piece of work, not just a lot of theory 
swimming around in your head.

How to read the three books 5
How to read the three books
If you are new to Claude Code, then read the three books in order. Each one builds on the skills from the 
one before it. You cannot create a cross-platform mobile app using Expo in Book 3 until you can build a 
website in Book 2, and you cannot build a website until you can build a simple command-line tool and 
use products like Git to manage your source code, which is what Book 1 teaches. Don’t worry when you 
read unfamiliar words like Expo and Git; there is a glossary later in this Introduction to explain what 
those terms and others mean.
Inside each chapter, look for several types of recurring boxes: 
• Watch out boxes warn you about a specific mistake or risk
• Good practice boxes give you a habit that improves your results
• What to ask next boxes give you one optional follow-up prompt you can send right after finishing 
the chapter’s task
• Real-world example boxes give you an example of a real-world need solved by real people using AI
Two more boxes point you outside the book:
• Learn more online boxes link to an official resource, such as documentation from the AI provider, 
or extra material like bonus books. Interfaces and features change often. When a detail is likely 
to change after you buy this book, I give you a link to a verified source instead of guessing.
• Sample files boxes link to a file or folder in this book’s online repository. Download these files 
when a chapter’s activity needs them, if you don’t want to use your own. You can open them, 
upload them into Claude Code, or copy from them, depending on what the chapter asks you to do.
You don’t need to use every box. Read the ones that help with what you’re doing right now.
Most chapters end with a  Try it now  section that gives you one task you can finish in five to fifteen 
minutes. The three end-of-book project chapters need an hour or more. The chapters also give you a 
few questions to check what Claude Code produced, so reviewing its work becomes a habit rather than 
an afterthought.
Get the sample files
Other Claude Code guides expect the reader to supply their own files to work with while learning skills. 
Claude Code Visual Bible provides sample files, so you don’t have to scramble to think of or create your 
own. These files are stored in a repository in my GitHub account so I can keep them updated.
Don’t worry! Although GitHub is designed for professional software developers, anyone can use it. For 
example, you can download all the folders and files in one go using the following link:
https://github.com/markjprice/claude-code-vb/archive/refs/heads/main.zip
Once the ZIP file is downloaded, extract its contents to your local computer folder.
Watch out: Unfortunately, none of Claude Code is available on the Free plan. Your plan 
must be Pro or higher, which covers everything you’ll need: the Claude Code for VS Code 
extension, as well as the Claude desktop app and Claude Code CLI.

A note about the figures in this book6
A note about the figures in this book
The word Visual in Claude Code Visual Bible is a promise. Every screenshot and diagram does one specific 
job: it helps you decide what to do, shows you what Claude Code is doing, walks you through an action, 
or helps you judge whether a result is good enough to use.
• Screenshots are cropped to the part of the screen that matters and enlarged so the interface text 
stays readable on a printed page. Where a screenshot shows several controls, I number them 
and explain each one in order.
• Diagrams are reserved for ideas that are hard to explain in a sentence, such as how a project 
holds context, or how a process moves from a trigger to a finished result.
I never place essential information only inside an image. When a figure matters to a task, the surrounding 
text explains it too, so the instructions still work even if a picture is hard to see.
One of my favorite benefits offered by my publisher is that for every purchase, Packt provides free PDF 
and online web versions. You can unlock your free benefits by turning to the Free benefits with your book 
section in the book’s front matter. This will allow you to zoom into full-color screenshots if that helps.
How this book handles a fast-changing Claude Code
Claude Code’s menus, buttons, and features change often. Books built only around today’s exact user 
interface would be out of date within months.
So, the books teach decisions and tasks that stay useful after the interface moves: how to judge whether 
code does what it’s supposed to, how to decide whether a user interface is easy for a user to understand, 
how to tell when a procedure is stable enough to automate. These long-lasting principles will serve you 
well while Claude Code evolves rapidly over the coming months and years.
Screenshots illustrate these ideas using the interface as it exists today, and each set of instructions 
combines a stable landmark, such as a menu’s purpose, with the exact label currently shown on screen. 
If a label changes, the landmark still points you to the right place.
Where a detail is likely to move, such as plan prices or a settings screen, I have placed it on a companion 
page you can check online instead of printing it here. I will keep that page updated after the book is 
printed, so the printed pages can stay focused on what to decide and why, not on details a future software 
update could make wrong.
Introduction Figure 4: A solid foundation, current screenshots, with fast-changing details updated 
in an online changes page in the book’s GitHub repository

Key terms to help you follow along 7
Visit https://github.com/markjprice/claude-code-vb/blob/main/changes.md for the current list of 
changes. I organize it by chapter number, so you can jump straight to the section that affects the page 
you are reading. This page shows:
• Interface changes: A new menu name, a moved button, or a renamed setting, matched to the 
chapter and step where the old version appears in this book.
• Plan and pricing changes: Current plan names, prices, and usage limits, since these move more 
often than the underlying features.
• Feature availability: Notes on when a feature described as a preview becomes generally available, 
or when a feature is removed.
• Region and account differences: Cases where a feature works differently, or not at all, depending 
on your country, device, or account type.
• Corrections: Any error identified in the book after printing.
Key terms to help you follow along
This glossary covers the terms used most often throughout the books:
Term Definition
Agent A program that can complete a multi-step task on its own, using tools such as reading a 
file, editing it, or running a command, instead of only replying with text. Claude Code 
works as an agent inside your local computer’s project folder.
API Short for application programming interface. A defined way for one piece of software to 
ask another piece of software for something, such as your app asking a weather service 
for today’s forecast.
Build brief A short document that describes the user and their problem, the smallest useful version 
to build, a few acceptance criteria, and a few non-goals.
Claude Chat The Claude mode built for conversations: questions, discussion, and shorter, focused 
work.
Claude Code The Claude mode built for software development: writing code, running tests, and 
working with Git repositories.
Claude Cowork The Claude mode built for longer work: research, connected files and apps, and finished 
documents, spreadsheets, presentations, or reports.
CLI Short for command-line interface. A way to use a program by typing commands instead 
of clicking buttons. The Claude Code CLI is the version of Claude Code you run this way, 
from a terminal or command line.
Commit A saved checkpoint in Git. It records the current state of your files, along with a short 
message describing what changed.
Component A reusable, self-contained piece of an interface, such as a button or a card, that you can 
use again in different parts of a website or app.
Context Information you give Claude, through your message, an uploaded file, or an earlier part 
of the conversation, that affects its response.

Key terms to help you follow along8
CSS Short for Cascading Style Sheets. The language used to control how a webpage looks by 
setting colors, layout, fonts, and spacing. Files have the .css file extension.
Deploy / Publish To make a finished website or app available for other people to actually use: publishing a 
website means putting it online at a public web address anyone can visit, while deploying 
a mobile app means submitting it to an app store (or sharing a test build through 
TestFlight or Google Play’s internal testing) so others can install it on their own phone.
Diff A side-by-side view of exactly what changed between two versions of a file, usually shown 
with removed lines in red and added lines in green.
Expo A framework built on top of React Native that handles most of the setup a mobile app 
normally needs. Book 3 uses Expo, together with Expo Router and Expo Go, to build, test, 
install, and run the mobile app you’re building directly on your own iPhone or Android 
phone while you develop it, without needing to submit it to an app store first.
Extension A small add-on you install inside VS Code to give it a new feature, such as the Claude 
Code extension, which lets you use Claude Code directly beside a code editor.
Flexbox / Grid Two CSS tools for arranging elements on a page: Flexbox arranges items in a single row 
or column; Grid arranges items into rows and columns.
Git A tool that tracks changes to your files over time, so you can save checkpoints of your 
work and return to an earlier version if something breaks.
GitHub A website for storing and sharing project files and their version history using Git. It 
is used here to host this book’s sample files and store extra materials like a list of 
corrections and bonus book content.
HTML Short for HyperText Markup Language. The language used to structure the content of a 
webpage, such as headings, paragraphs, images, and links. Semantic HTML means using 
HTML elements that describe what a region of a page is for, such as <header>, <nav>, 
<main>, and <footer>, instead of generic containers for everything. Files have the .html 
or .htm file extension.
JavaScript A programming language that adds interactivity and behavior to a website, such as 
responding to clicks or validating a form. Claude Code writes this code for you. Files 
have the .js file extension.
Markdown A simple text format that lets you add headings, bold words, and lists to a plain text file 
with ordinary keyboard characters. Files have the .md file extension. Claude Code and 
other coding assistants use Markdown files extensively.
Package A piece of code someone else has written that you add to your project so you don’t have to 
write it yourself, such as a tool for handling dates or validating a form.
Permission Claude Code’s built-in check before it does something that could affect your files or 
system, such as running a command, so you can review it first.
Persistence Saving data somewhere, such as the phone’s own file storage, that survives the app 
closing, so it’s there again next time it opens.
Project The folder of files that make up what you’re building: your code, assets, and 
configuration. Claude Code reads and edits files inside your current project.
Prompt The message you send Claude: what you want it to do, and what a good answer should 
include.

What prerequisites do you need? 9
React Native A framework for building mobile apps for both iOS and Android from one shared 
codebase. Book 3 uses React Native together with Expo to build and test the app.
Repository (aka 
repo)
A folder that Git is tracking. It holds your project’s files together with their full history of 
changes.
Responsive 
design
A design that rearranges its layout to fit the visitor’s screen width, from a narrow phone 
to a wide desktop, rather than simply shrinking.
Terminal (aka 
command line)
The window where you type and run commands, such as moving between folders or 
starting Claude Code.
TypeScript JavaScript with an added layer that catches certain mistakes before your code even runs, 
such as treating a number like a word. Files have the .ts or .tsx file extension.
Validation Checking that what someone entered in a form makes sense, such as a required field or a 
genuine-looking email address, before it’s submitted.
VS Code Short for Visual Studio Code. A free, popular code editor from Microsoft. This book uses 
it together with the Claude Code extension to edit code and configuration files.
Introduction Table 2
What prerequisites do you need?
You need very little to start Book 1:
• Claude Code works on Windows, macOS, and Linux computers. Building a website or a mobile app 
needs a full computer with a code editor and a terminal. You cannot use a phone or a tablet. This 
book primarily uses the Claude Code extension for VS Code, although you will also be introduced 
to the Claude desktop app and the Claude Code CLI that provide alternative ways of working.
• A Claude Pro subscription, or higher, is required for all Claude Code features.
• An iPhone or Android phone. You’ll use the hardware device in Book 3 to install and test the 
mobile app you build.
• Everyday comfort with your computer: installing an application, and finding and organizing 
files and folders. A willingness to read short pieces of code, try things out, and investigate the 
occasional error message. You do not need any programming background beyond that. Claude 
Code handles the code; you direct it and check its work.
A few more things will help before you turn the page:
• Claude Code Visual Bible  covers Claude Code. It does not teach Chat or Cowork. If your goal is 
to do research, have conversations, create documents, analyze spreadsheets, define repeatable 
skills, or automate recurring tasks, look for the companion title, Claude Visual Bible.
• Treat every Claude response in this book as a draft to review, not a finished answer to trust 
automatically. Each chapter shows you what to check. A wrong answer stated with confidence 
can still cost you time, money, or credibility, so this habit is worth building early and often.
• Keep a notebook, document, or note app open as you read. Several chapters ask you to try a 
short task, and you will want somewhere to keep what you produce for the project at the end of 
each book.

What prerequisites do you need?10
Introduction Figure 5: You supply the ideas, taste, and judgment; Claude supplies the coding  
knowledge and implementation skills
With that, you are ready to open Book 1 and learn how to build tools with Claude Code.

Book 1
Build Tools with Claude Code
In Book 1, you will learn to work with Claude Code safely, before you build anything you plan to publish 
or ship. You will set up a workspace in VS Code, then turn a rough idea into a short build brief Claude 
Code can act on. You will practice giving Claude Code clear instructions, reading its plans before it 
changes a single file, and reviewing every change it makes. Git will give you a way to save a checkpoint 
of your work, so you can try something new without losing what already works. You will also learn to 
debug one problem at a time instead of guessing at a fix.
By the end of Book 1, you will have used these skills to build a small command-line tool of your own, 
and you will be ready to bring the same habits to the website you build in Book 2 and the mobile app 
you build in Book 3.

Chapter 1.1 Understand What Claude Code Does12
Book 1 has twelve chapters, including an end-of-book project:
1.1 Understand What Claude Code Does  12
1.2 Set Up Your Builder Workspace  18
1.3 Find Your Way Around the Terminal  21
1.4 Complete Your First Claude Code Project  27
1.5 Recognize the Pieces of Software  31
1.6 Turn an Idea into a Build Brief  34
1.7 Give Claude Instructions It Can Use, Then Plan Before It Edits  40
1.8 Give the Project a Memory  45
1.9 Review Changes and Save Checkpoints with Git  48
1.10 Debug and Test One Cause at a Time  54
1.11 Protect Secrets and Question Generated Code  58
1.12 Project – Build a Tool You Would Use  62
Chapter 1.1 Understand What Claude Code Does
In this chapter, you will not build anything yet. You will work on something more useful first: a clear 
picture of what Claude Code actually does when you ask it for help.
That picture is important to understand before you install anything. Claude Code can read your files, 
write new ones, and run commands on your computer. It can do far more than a chat window that only 
replies with text. Knowing how it works, and where you still need to make the decisions, will help you 
use it with confidence from your very first session.
By the end of this chapter, you should be able to explain what makes Claude Code different from chatting 
with Claude, describe the loop it follows on every task, and list all the judgments that stay your job no 
matter how good its work looks.
From chat assistant to coding agent
You have probably chatted with Claude before: you type a question, Claude replies, and the conversation 
continues. Claude reads what you wrote, thinks about it, and writes back. Nothing changes outside that 
conversation.
Claude Code goes much further. It is an agent: a program that can carry out a task with several steps on 
its own, using tools such as reading a file, writing a file, or running a command, instead of only replying 
with text or a document to download. When you ask Claude Code to add a page to your website, it does 
not just describe how to do it. It opens your project folder, looks at the files already there, writes the 
new page, and can start a local preview so you can see the result.
Download the PDF version of this book
Your purchase includes a DRM-free PDF copy of this book, the code bundle, and a range 
of exclusive benefits. To unlock everything, follow the Free benefits with your book section 
in the front matter.

Chapter 1.1 Understand What Claude Code Does 13
This difference is why Claude Code needs a project folder and a terminal, which you will set up in 
the next chapter. A chat conversation with Claude can live entirely on a webpage and be executed on 
Anthropic servers in the cloud. An agent needs somewhere to work: your files, on your own computer.
Being an agent does not mean Claude Code should be allowed to work without you. It still needs your 
instructions, and it should still stop and ask before doing anything irreversible or risky. Think of it less 
like a search engine and more like a capable assistant who checks in with you at each stage of a task.
Figure 1.1A: Comparing a chat with Claude versus Claude Code working as an agent on your local 
computer
You direct the work while Claude writes the code
This is not a traditional programming book. You will not work through lessons about JavaScript syntax, 
memorize language rules, or learn how to write every function yourself. Claude Code already has that 
knowledge and performs most of the coding work for you.
Your contribution is different, but no less important. You bring the idea for the website or mobile app. 
You decide who it is for, what it should do, how it should look, and what would make it useful. You 
describe the result you want, inspect what Claude produces, and decide whether to approve it or ask 
for changes.
Think of yourself as the creative director or manager of a small programming team. A good manager 
does not need to perform every specialist task personally. They need enough understanding to give 
clear directions, recognize good work, notice problems, and make informed decisions. Claude Code 
and its agents supply the detailed coding knowledge. You supply the purpose, taste, judgment, and 
final approval.
The working process throughout is therefore:
1. Imagine what you want to create
2. Direct Claude by carefully describing the intended result and providing clear guardrails

Chapter 1.1 Understand What Claude Code Does14
3. Let Claude code the feature and run appropriate checks
4. Inspect the result in the browser, app, terminal, and project files
5. Decide whether to approve it or request another revision
Figure 1.1B: Agent-directed development is an iterative process: imagine the result, direct Claude, 
inspect its work, and decide whether to approve or revise it
You will still learn about software development. You will become familiar with project folders, files, 
components, commands, tests, errors, deployment, and the decisions involved in producing a useful 
application. The difference is that you will learn these things to direct and evaluate the work, not so 
that you can reproduce every line of code from memory.
Claude supplies the syntax. You supply the taste and judgment that turn generated code into a product 
worth using.
The idea-plan-approval-edits-tests-review loop
Every task you give Claude Code, from a one-line fix to a whole new feature, moves through the same 
six-stage loop:
1. Idea: You describe what you want, in your own words.
2. Plan: Claude Code reads the relevant files in your project and proposes a short series of steps.
3. Approval: You review the plan and approve it or ask for changes.
4. Edits: Claude Code edits the files the plan names.
5. Tests: Claude Code runs commands to check its own work, such as starting a preview or running 
a test.
6. Review: You look at what changed and decide whether it is good enough to keep.
Figure 1.1C: Every task moves through the same loop: you supply the idea, Claude Code plans, you 
approve or ask for changes, Claude makes edits and tests, and finally you review the result before 
the next idea begins

Chapter 1.1 Understand What Claude Code Does 15
After reviewing the work Claude Code did for you, the loop starts again with your next idea. A big project 
is really a long chain of small trips around this loop, not one giant request. You will use this same six-
stage pattern throughout every chapter in this book, whether you are building a static webpage or an 
interactive mobile app screen.
Later chapters go deeper into each stage. You will learn how to write a brief Claude Code can act on, 
how to read the exact lines that changed in a file, and how to save a checkpoint of your work before 
you move to the next idea. For now, the loop itself is the idea to hold onto: idea, plan, approval, edits, 
tests, review, and back to idea.
What still requires human judgment
Claude Code can plan, write, and test code faster than you can type. That is exactly why the review stage 
matters so much. Claude Code does not know your users, your taste, or your app idea or business the 
way you do, and it cannot tell on its own whether technically working code is actually the right result.
Some decisions stay yours no matter how good Claude Code’s output looks:
• Whether the plan matches what you asked for, not just something that runs without obvious errors.
• Whether the wording, colors, and design fit what you want your website or app to say about you.
• Whether the tests Claude Code ran are the right tests for what you care about.
• Whether to approve a request to install a package, connect to the internet, or run a command 
you do not recognize. 
• Whether it is safe to share a file, a password, or personal information with Claude Code at all.
Treat every response from Claude Code as a draft that needs your review, not a finished answer to trust 
automatically. That single habit will save you more time and trouble than any prompt trick you read in 
a blog post. You will practice it in almost every chapter that follows.
Good practice: Read a plan before you approve it, even when you are in a hurry. A plan 
takes seconds to skim and can save you from a change that solves the wrong problem.
Watch out: You will see claims online that a single, perfectly worded (aka “one shot”) 
prompt can produce a finished result on the first try. Treat these claims with caution. 
The same prompt can produce different results on different days, even from the same 
person, because the words alone do not provide everything Claude Code needs. What is 
in your project folder, which files already exist in a project, and what you approved in an 
earlier session all shape the outcome as much as the prompt itself. A more useful habit is 
to expect a first attempt to get you close, not finished, and to plan for one or two rounds 
of review and revision as the normal process, not a sign the prompt failed.
Watch out: Claude Code can edit files and run commands directly in your project. Do not 
approve a plan you do not understand, and do not skip checking a result just because it 
looks fine at a glance. A page can look correct and still contain a broken link, a wrong 
price, or a privacy problem hiding underneath.

Chapter 1.1 Understand What Claude Code Does16
In Chapter 1.2, you will install VS Code and its Claude Code extension to manage the process. For now, 
here’s an annotated simulated screenshot:
1. VS Code shows the project, including the folder hierarchy and files.
2. The Claude Code for VS Code extension shows the integrated chat window:
Figure 1.1D: A simulated Claude Code session working next to a project’s file tree in VS Code that 
shows what Claude Code can see. The panel on the right shows Claude Code proposing a plan 
before it changes anything.
Pick an idea worth building
You do not need a finished plan yet, just a starting point. Later chapters, especially Chapter 1.6, will 
teach you how to turn a rough idea into a proper build brief. Right now, the goal is smaller: describe 
one website, app, or tool you would enjoy building, real or imaginary.
If an idea already comes to mind, use it. If nothing comes to mind, think about a small problem you have 
noticed in your own life, or a hobby you would like to support with a tool of your own. A few starting 
points that have worked well for other readers:
• A page that shows off a hobby or a small collection, such as your photography or a list of books 
you have read
• A tool that tracks something you care about, such as a habit, a workout, or a reading list
Real-world example: A small business owner wanted a simple booking page for her 
website but had never written a line of code. She described the page to Claude Code in 
everyday language: what visitors needed to see, and what happened when they clicked 
Book a session. Claude Code proposed a plan, built the page, and started a preview so 
she could click through it herself. She caught a mistake early: the confirmation message 
did not mention her cancellation policy. She asked for that one fix, checked the page 
again, and only then considered the page ready to share with a visitor.

Chapter 1.1 Understand What Claude Code Does 17
• A simple site for a local group, club, or small business you know
• A game or quiz built around a topic you already enjoy
None of these need to be practical or original. An imaginary idea works just as well as a real one, as 
long as it is specific enough to describe in a sentence.
If you would like help finding an idea, ask Claude to interview you about it. Open Claude on the web, 
in the desktop app, or however you already use it, since you do not need Claude Code installed for this. 
Try a prompt like this:
Interview me to discover my interests, then help me generate five ideas for websites 
and apps that would maintain my interest while I learn to build them with Claude 
Code.
Answer its questions honestly, and read through the ideas it suggests. Pick the one that appeals to you 
most, even if you are not sure yet how it would actually get built.
Try it now
You do not need Claude Code installed for this activity. Open your notebook, document, or note app 
and pick one website or app idea, real or imaginary, that you would like to build one day:
1. Write one sentence describing the idea you would give Claude Code first.
2. Write one or two sentences guessing what you expect the plan to include.
3. Write one thing you would want to review yourself before you trusted the result, even if the plan 
looked reasonable.
Keep these notes. You will use ideas like this one again when you write your first build brief later in Book 1.
Good practice: Choose an idea small enough that you can picture it finished. “A website 
for my bakery” is easier to hold in your head than “a platform for local businesses.” You 
can always grow a small idea into something more ambitious later.
Sample files: I ran this process several times, role-playing as different people, and you 
can read the resulting suggestions here: https://github.com/markjprice/claude-code-
vb/blob/main/docs/ideas/README.md.
What to ask next: Describe the idea you picked and ask Claude to think through the plan 
stage with you, before any real building begins: 
Here's an idea I'd like to build one day: [describe your idea in a 
sentence]. Without writing any code, walk me through what the first few 
steps of a plan might look like, and tell me one part that could be 
trickier to build than it sounds.
Compare its answer with what you guessed in Try it now, Step 2. A plan you can picture 
stage by stage is a sign the idea is ready for the build brief you will write in Chapter 1.6.

Chapter 1.2 Set Up Your Builder Workspace18
Check the result
 Can you explain, in your own words, what makes Claude Code an agent rather than only a chat 
assistant?
 Can you list the six stages of the build loop, in order?
 Can you name at least two decisions that stay your responsibility?
You now know what makes Claude Code different from a chat conversation, and the loop it follows on 
every task: idea, plan, approval, edits, tests, and review. The next chapter turns that understanding 
into an actual workspace. You’ll install VS Code and the Claude Code extension, sign in, and open your 
first project folder.
Chapter 1.2 Set Up Your Builder Workspace
In this chapter, you will install the two tools you need to start building: Visual Studio Code, usually 
shortened to VS Code, and the Claude Code extension that runs inside it. You will also learn where the 
Claude desktop app and the Claude Code CLI fit in. You will sign in with your Anthropic account, open 
a folder to work in, and confirm that Claude Code can see it.
By the end of this chapter, you should have Claude Code open, signed in, and looking at an empty project 
folder, ready for your first build in Chapter 1.4.
Install VS Code and Claude Code
VS Code is a free code editor made by Microsoft. It is where you will read and edit files, run commands, 
and talk to Claude Code, all in one window.
Let’s install it now:
1. Go to https://code.visualstudio.com/ and download the installer for your operating system.
2. Run the installer and accept the default options.
3. Start Visual Studio Code.
4. Open the Extensions view. To do this, select the square icon in the left sidebar, or navigate to View 
| Extensions in the menu, or press Ctrl+Shift+X on Windows and Linux, or Cmd+Shift+X on Mac.
5. In the search box, type Claude Code.
6. Find the Claude Code for VS Code extension published by Anthropic with more than 23 million 
downloads and click Install:
Learn more online: Anthropic’s official Claude Code documentation explains the product’s 
current capabilities and how the agent loop works under the hood. Check it at https://
code.claude.com/docs/en/overview for the latest details, since features and menus can 
change after this book is printed.
Watch out: You need a computer running Windows, macOS, or Linux, an internet 
connection, and a Claude subscription of Pro or higher. Claude Code is not available on 
the Free plan.

Chapter 1.2 Set Up Your Builder Workspace 19
Figure 1.2A: Install the Claude Code for VS Code extension
Sign in and choose a project folder
Claude Code needs two more things before it can help you: your sign-in, and a folder to work in. A 
project is the folder of files that make up what you are building. It might hold one file today and dozens 
later, but Claude Code only reads and edits files inside the project folder you open:
1. Open the Command Palette. You can navigate to View | Command Palette in the menu, or press 
Ctrl+Shift+P on Windows and Linux, or Cmd+Shift+P on Mac.
2. Type claude and then select Claude Code: Open in New Tab.
3. The first time you do this, VS Code opens a sign-in page in your browser. Select Claude.ai 
Subscription to log in with the Anthropic account that has your Claude subscription.
4. Return to VS Code once the sign-in page confirms you are logged in.
5. Choose File | Open Folder.
6. Create a new, empty folder. Give it a short, plain name with no spaces, such as my-first-project, 
and select it. Give every new idea its own empty folder instead of reusing one folder for several 
unrelated projects. It keeps Claude Code focused on the files that are needed for the task in front 
of you, and it keeps one project’s mess out of another’s.
7. VS Code reopens with that folder as your project. The file tree on the left is empty for now. That 
is expected. You have not created any files yet.
8. If VS Code is in Restricted Mode, click Manage or Restricted Mode, select Trust, and then close 
the popup window.
Figure 1.2B: VS Code opens your project folder. The Claude Code panel reads that folder and talks 
to Claude to plan and make changes, with routine or safe edits approved automatically under 
Auto mode.

Chapter 1.2 Set Up Your Builder Workspace20
Confirm the setup
Before you ask Claude Code to build anything, confirm the two tools are actually connected: VS Code 
to your project folder, and the Claude Code extension to your account:
1. In the Claude Code panel, type a simple, harmless question, such as Can you see the files in 
this folder?
2. Send the message.
3. Read the reply. Claude Code should describe the folder correctly, for example by telling you it is 
empty, or by naming a file if you already added one.
Figure 1.2C: Claude Code confirming the new project folder is empty
If Claude Code replies sensibly about your actual folder, your workspace is ready. If you see a sign-in 
prompt again, or an error instead of a reply, repeat the sign-in step before continuing.
Where the terminal and desktop app come in
This book uses Claude Code through the VS Code extension for most chapters, since it keeps your code 
editor, your files, and Claude Code in one window. VS Code also has a built-in terminal, which you will 
start using in the next chapter to run a small number of commands directly. 
Claude Code also has a separate desktop app you can install on its own, useful for reviewing changes 
or running tasks outside an editor. This book does not require the desktop app, so feel free to explore 
it later once you are comfortable with the extension.
Watch out: A project folder can hold more than your code. If you open a large folder 
that also contains unrelated personal files, financial records, or other people’s private 
documents, Claude Code can see everything inside it. Create a fresh, empty folder for 
each new project instead of pointing Claude Code at a folder that already holds your 
whole desktop or documents library.
Watch out: You may have other AI chatbot extensions installed as well as Claude Code. 
For example, GitHub Copilot Chat. Ensure you are in the chat window you expect before 
typing a prompt.

Chapter 1.3 Find Your Way Around the Terminal 21
Try it now
If you have not already:
1. Install VS Code.
2. Install the Claude Code for VS Code extension from the Extensions view.
3. Sign in with your Anthropic Claude account.
4. Create a new, empty folder named my-first-project and open it in VS Code.
5. Open the Claude Code panel, ask it whether it can see the files in your folder, and read its reply.
Check the result
 Does VS Code show your new folder’s name at the top of the window or in the file tree?
 Did Claude Code reply sensibly when you asked whether it could see your folder?
 Do you know where the Claude Code panel and the Extensions view are, so you can find them 
again next chapter?
Your workspace is installed, signed in, and open on an empty project folder. The next chapter adds one 
more tool you’ll use throughout this book: the terminal, where you’ll learn to move around a folder and 
start a Claude Code session from the command line.
Chapter 1.3 Find Your Way Around the Terminal
In this chapter, you will learn just enough about the terminal to move around your project folder and 
start a Claude Code session from it. You will not become a command-line expert, and you do not need 
to be one. You need five commands and a clear picture of where you are.
Real-world example: A university student wanted to learn to build a portfolio website 
but had never opened a code editor before. He installed VS Code and the Claude Code 
extension on his laptop in a few minutes, signed in with the same Anthropic account he 
already used for Claude on the web and in the desktop app, and created an empty folder 
called portfolio-site. Confirming the setup with one simple question, before asking 
for anything real, meant his first genuine request in the next chapter went smoothly.
What to ask next: Once Claude Code confirms it can see your folder, try asking: 
In everyday, non-technical language, what can you help me build in this 
folder? 
This is a safe way to explore what Claude Code offers before you commit to a real task.
Learn more online : Anthropic’s official setup guide for the VS Code extension covers 
current system requirements, sign-in options, and troubleshooting steps. Check it at 
https://code.claude.com/docs/en/vs-code, since install steps and menu text can change 
after this book is printed.

Chapter 1.3 Find Your Way Around the Terminal22
You need VS Code and the Claude Code extension from the last chapter, and the empty project folder 
you created. By the end of this chapter, you should be able to open a terminal, move into a folder, list 
what’s inside it, create a new one, and run claude from the right place.
Prompt, path, and current folder
A terminal, also called the command line, is a window where you type commands instead of clicking 
buttons. It looks plain, but it can do almost anything a mouse can, often faster once you know a few 
commands.
Open one now inside VS Code. Select View | Terminal, or Terminal | New Terminal from the menu. A 
panel opens at the bottom of the window, usually showing a short line ending in a symbol such as $ or 
>. This line is the prompt. It is waiting for you to type something.
Figure 1.3A: Terminal in VS Code
The prompt also tells you your current folder, the folder your commands act on right now. If you type a 
command to create a file, it appears there, not somewhere else on your computer. Every file and folder 
on your computer has a path, an exact address that describes where to find it, such as C:\claude\my-
first-project or Documents/my-first-project. Think of the current folder as “where you are standing,” 
and a path as directions to somewhere else.
cd, list, create, and stop
These filesystem commands cover almost everything you need to manage your project folders:
• cd foldername moves into a child folder aka subfolder.
• cd .. moves up one level, out of the current folder.
• ls lists what’s inside the current folder, on macOS and Linux. On Windows, use dir in Command 
Prompt, though ls also works in the PowerShell terminal VS Code uses by default.
• mkdir foldername creates a new, empty folder with the specified name.
• Ctrl+C stops whatever command is currently running, such as a preview server you want to shut 
down.
• Pressing the up arrow shows your previous command, so you rarely need to retype one.
Try a few of these now in your my-first-project folder. List what’s inside it. It should be empty. Create 
a folder called notes with mkdir notes, then list the contents again to see it appear.
Watch out: Typing a command in the wrong folder can create a file in the wrong place, or 
point Claude Code at the wrong project entirely. Before you run a command that changes 
anything, check the folder name shown in the prompt.

Chapter 1.3 Find Your Way Around the Terminal 23
Install Claude Code CLI
The Claude Code for VS Code extension itself doesn’t install the claude CLI. The extension just gives 
you a nicer interface to it. You still need the CLI installed separately, which is what these steps set up:
1. On Windows, start PowerShell.
2. Enter the command to install Claude Code CLI:
irm https://claude.ai/install.ps1 | iex
3. On macOS or Linux, open Terminal and enter curl -fsSL https://claude.ai/install.sh | bash 
instead, then skip to the Run Claude in the right folder section.
4. You should see a successful installation message:
Setting up Claude Code...
√ Claude Code successfully installed!
  Version: 2.1.251
  Location: C:\Users\markj\.local\bin\claude.exe
  Next: Run claude --help to get started
‼ Setup notes:
  ● Native installation exists but C:\Users\markj\.local\bin is not in your 
PATH. Add it by opening: System Properties →
    Environment Variables → Edit User PATH → New → Add the path above. Then 
restart your terminal.
✅  Installation complete!
5. In the Windows Start menu, search for Edit the system environment variables:
Figure 1.3B: Editing Windows system environment variables
6. In the System Properties dialog box, select the Environment Variables button.
7. In User variables, select Path, and select Edit….
8. In the Edit environment variable dialog box, select the New button, type the location shown in 
your installation message, for example, C:\Users\markj\.local\bin, and click OK.
9. Click OK, then click OK.
10. Close PowerShell.

Chapter 1.3 Find Your Way Around the Terminal24
Run Claude in the right folder
You already opened Claude Code once, through the VS Code extension in the last chapter. You can also 
start it directly from the terminal, using the same current-folder idea you just practiced:
1. Exit and restart VS Code to ensure it has recognized the change to the system path.
2. Open a terminal in VS Code.
3. Use cd to move into your project folder, if you are not already there.
4. Type claude and press Enter.
5. A Claude Code session starts, reading the folder you are currently in as its project.
Figure 1.3C: An initial Claude Code CLI session in Terminal in VS Code
6. Walk through the initial setup of Claude Code CLI, including choosing a color theme and login 
method. You will probably want to select 1. Claude account with subscription:
Select login method:
 ❯ 1. Claude account with subscription · Pro, Max, Team, or Enterprise
   2. Anthropic Console account · API usage billing
   3. 3rd-party platform · Amazon Bedrock, Microsoft Foundry, or Vertex AI
7. Authorize Claude Code to connect to your Claude chat account.
8. Read the security notes:
Security notes:
 1. Claude can make mistakes.
    You're responsible for Claude's actions and should always
    review them, especially when running code.
 2. Due to prompt injection risks, only use it with code you trust
    Learn more: https://code.claude.com/docs/en/security
9. If prompted, allow Claude Code to access your project:
Accessing workspace:
 C:\claude\my-first-project

Chapter 1.3 Find Your Way Around the Terminal 25
 Quick safety check: Is this a project you created or one you trust? (Like your 
own code, a well-known open source project, or work from your team). If not, 
take a moment to review what's in this folder first. Claude Code'll be able to 
read, edit, and execute files here.
   No, exit
 ❯ Yes, I trust this folder
10. Once you’ve completed the initial setup steps, you will see the claude prompt:
Figure 1.3D: The Claude Code CLI terminal prompt
11. At the claude prompt, you can type / to start a slash command. To leave, type /exit, or press 
Ctrl+C twice.
Both the terminal command and the extension panel reach the same Claude Code. This book mostly uses 
the extension panel, since it keeps your files and your conversation with Claude in one window. Knowing 
the claude command is still important: later chapters use the terminal for other short commands, and 
it is the quickest way to start a session in a folder you have just navigated to.
Check your usage
Claude Code keeps a running count of how much of your plan it has used, and you can check it without 
leaving the terminal.
Good practice: Before you run a command that creates or changes something, glance 
at the folder name in the prompt. A few seconds of checking prevents files landing in 
the wrong project.
Real-world example: A freelance designer kept a separate folder for each client’s small 
website. Using cd to jump between client-a-site and client-b-site let her switch 
projects in seconds, and Claude Code always saw only the one project she was actually 
working on at that moment.

Chapter 1.3 Find Your Way Around the Terminal26
While a session is running, type /usage and press Enter. If you’re on a subscription plan such as Pro 
or Max, Claude Code shows how much of your current usage window remains and when it resets. If 
you’re paying per API call instead, it shows the running cost of the session so far.
Checking in partway through a longer building session is worth the habit. Seeing your usage before 
you start a demanding task is more useful than discovering it mid-task, when a limit can interrupt work 
you would rather finish first.
Try it now
Let’s ensure you can perform basic command-line tasks:
1. Open a terminal in VS Code and confirm you are in your my-first-project folder.
2. List the folder’s contents.
3. Create a new folder called notes (if you have not already).
4. Move into notes, then use cd .. to move back out.
5. Run claude to start a session from the terminal, check your usage, and then leave it with /exit.
Check the result
 Can you open a terminal in VS Code without help?
 Did ls or dir show the notes folder after you created it?
 Were you able to move into the notes folder and back out again?
 Did claude start a session, and did /exit close it?
You can open a terminal, move around your project, and start Claude Code from wherever you are 
standing. The next chapter puts that setup to its first real test: asking Claude Code to build something, 
and proving for yourself that the result actually works.
Good practice: Glance at /usage before you start something that will take a while, not 
partway through it. Knowing how much room you have left helps you decide whether to 
press on or wrap up your current step first.
What to ask next: Ask Claude Code: 
What does the claude command do differently from the extension panel?
Learn more online: The five commands here cover what this book needs. For the full 
range of terminal commands and the complete Claude Code CLI reference, see https://
code.claude.com/docs/en/cli-reference.

Chapter 1.4 Complete Your First Claude Code Project 27
Chapter 1.4 Complete Your First Claude Code Project
In this chapter, you will ask Claude Code to build something for the first time: a tiny webpage with a 
heading and a short paragraph. You will review what it proposes, approve the parts you are comfortable 
with, and open the result yourself to confirm it actually works.
You need the workspace from Chapter 1.2, open in your my-first-project folder. Nothing here needs 
the internet beyond what Claude Code itself uses, and nothing you build in this chapter leaves your 
computer. By the end, you will have completed one full trip around the loop from Chapter 1.1, with a 
real result on screen.
Ask for a tiny webpage
Open the Claude Code panel in your project folder and describe a small, specific result. A vague request 
such as “build me a website” gives Claude Code too much room to guess what you want. A small, specific 
request is easier to check.
Try a prompt like this:
Create a single HTML file called index.html with a page heading that says 'Hello, 
Builder' and one short paragraph introducing me. Do not add any styling or 
JavaScript yet.
Naming the exact file, the exact heading text, and what to leave out gives Claude Code a target you can 
verify at a glance once it finishes.
Figure 1.4A: Asking Claude Code to create a simple HTML webpage

Chapter 1.4 Complete Your First Claude Code Project28
Review the proposed files and permissions
Before Claude Code creates or changes a file on your computer, it decides how much to check with you 
first. By default, Claude Code runs in Auto mode. In Auto mode, it checks each action against a set of 
safety rules and carries out the ones it judges safe without stopping to ask you. An action that would 
be hard to undo, that could destroy something, or that reaches outside your project, such as deleting 
a file or contacting an outside service, either gets replaced with a safer alternative or stops and asks 
for your permission. This is the approval gate from the loop diagram in Figure 1.1C, adjusted so it only 
interrupts you for actions that need a closer look.
You can choose a different mode instead. In the Claude Code chat window, click the mode indicator to 
see your options:
• Auto (default): Claude Code checks each action and only stops to ask about the ones it judges risky.
• Manual: Claude Code asks your permission before every file change and every command.
• Plan: Claude Code researches your project and proposes a plan first, without changing anything 
until you approve it. Chapter 1.7 covers this mode in detail.
Figure 1.4B: Claude Code mode indicator
While you are still learning what Claude Code does well, switch to Manual mode so you see every request 
it makes. You can always switch back to Auto once you trust its judgment on routine changes. A fourth 
option, Bypass Permissions, skips these checks entirely. Leave it alone for now. It removes the safety 
net this book is built around.
If you select Manual mode:
1. Read the plan or the summary Claude Code gives you before it acts. It should mention creating 
one file, index.html, with roughly the content you asked for.
2. When Claude Code asks to create the file, look at what it shows you before you approve it.
3. Approve the request if it matches what you asked for.

Chapter 1.4 Complete Your First Claude Code Project 29
Figure 1.4C: Claude Code asking for permission
You will meet permission requests often throughout this book, for creating files, running commands, 
and more, whether Claude Code raises them automatically in Auto mode or every time in Manual mode. 
Chapter 1.11 goes deeper into the different kinds of requests and what each one means. For now, the 
habit to build is simple: read before you approve.
Open the result and prove it works
A file existing is not the same as a working result. Open index.html in your web browser, either by 
asking Claude Code to open it for you, or by finding the file in your project folder and opening it yourself.
Check three things:
• The heading reads “Hello, Builder,” exactly as you asked
• Your short paragraph appears beneath it
• Nothing else appears that you did not ask for, such as extra styling or placeholder text you did 
not request
If all three are true, you have proven the result works, not just that Claude Code said it was done.
Figure 1.4D: Your first build follows the same loop from Chapter 1.1, applied to one small, specific 
request
Good practice: Ask for one small, specific thing at a time, especially while you are still 
learning what Claude Code does well. A specific first request is easier to check than a 
broad one, and a result you can fully verify builds real confidence.

Chapter 1.4 Complete Your First Claude Code Project30
Try it now
Put this chapter’s ask, review, and verify sequence into practice on your own tiny page:
1. In your my-first-project folder, ask Claude Code to create index.html with a heading and a 
short paragraph, using a prompt like the one in this chapter.
2. Read the plan or summary Claude Code gives you before it creates the file.
3. Approve the request.
4. Open index.html in your browser.
5. Check the heading, the paragraph, and that nothing extra appears.
Check the result
 If you’re using Auto mode, did Claude Code either create the file on its own or explain why it 
stopped to ask you first? If you switched to Manual mode, did it ask your permission before 
creating the file?
 Does the heading in your browser match exactly what you asked for and does your paragraph 
appear beneath it?
 Is the page free of anything you did not ask for?
You have completed one full trip around the loop from Chapter 1.1, from a specific request to a page 
you checked yourself. Before you ask for anything bigger, the next chapter gives you the vocabulary to 
recognize what you’re looking at: the pieces every website, app, and tool is built from.
Watch out: Claude Code sometimes adds small extras it thinks are helpful, such as basic 
styling or an extra sentence. That is not wrong, but it is not what you asked for either. 
Reviewing the actual result against your original request, rather than assuming it matches, 
is a habit worth keeping for every build in this book.
Real-world example: A retired teacher, new to building anything on a computer beyond 
documents and spreadsheets, asked Claude Code for exactly this kind of tiny page as her 
first attempt. Seeing her own words appear correctly in a browser, after approving one 
clear request, convinced her the rest of this book was worth the time.
What to ask next: Once your page looks right, try a small follow-up instead of starting over:
Change the heading to say 'Hello again' instead, and leave everything 
else the same.
This previews something you will do constantly while building: asking for one focused 
change rather than a whole new page.
Once you have a claude session running in your project folder, try:
List the folders and files you can see, and tell me what a typical 
project like this usually contains.

Chapter 1.5 Recognize the Pieces of Software 31
Chapter 1.5 Recognize the Pieces of Software
In this chapter, you will learn to recognize the main pieces that make up a website, an app, or a small 
tool, and the plain-language names for them. You will not learn to write these pieces yourself. Claude 
Code handles the writing. You need to recognize what you are looking at, so you can follow along, ask 
sensible questions, and spot when something looks out of place.
You do not need any files open for this chapter. By the end, you should be able to look at a folder of project 
files, or a short piece of code Claude Code shows you, and say roughly what kind of piece each part is.
User interface, logic, data, and services
Almost any piece of software, from a simple webpage to a full mobile app, is built from four kinds of 
parts:
• User Interface (UI): What a person actually sees and touches, such as buttons, text, and images 
on a screen.
• Logic: The rules that decide what happens, such as what a button does when tapped, or how a 
total gets calculated.
• Data: The information the software stores and uses, such as a list of habits, a username, or a 
saved setting.
• Services: Things outside the app itself that it talks to, such as a weather service, a payment 
processor, or a server that stores your data online.
Figure 1.5A: Almost every app is built from these four kinds of pieces, whether it has one file or a 
thousand
Not every small project uses all four. The tiny page you built in Chapter 1.4 was almost entirely interface, 
with no logic, data, or services yet. Later chapters add each of the others, one at a time, so you can 
watch a project grow from one kind of piece to several.

Chapter 1.5 Recognize the Pieces of Software32
HTML, CSS, JavaScript, and other technologies
Many languages and technologies appear throughout this book. Each one plays a different role, and 
recognizing which one you are looking at tells you a lot about what a piece of code does:
• HTML is short for HyperText Markup Language, and it describes the structure of a webpage: 
which parts are a heading, a paragraph, a button, or a list.
• CSS is short for Cascading Style Sheets, and it describes how that structure looks: colors, spacing, 
fonts, and layout.
• JavaScript describes what happens when someone interacts with the page, such as clicking a 
button or typing into a form. It is the language behind logic and behavior on the web.
• TypeScript is JavaScript with an added layer that catches certain mistakes before your code 
even runs, such as accidentally treating a number like a word. You will meet it later, when Book 
3 introduces React Native for building a mobile app.
• HTTP is short for HyperText Transfer Protocol, and it is used by web browsers and other client 
applications to request resources from web servers and services.
• JSON is short for JavaScript Object Notation, and it describes structured data files.
• XML is short for eXtensible Markup Language, and it describes structured data files.
• SQL is short for Structured Query Language, and it describes data manipulation and queries.
You do not need to memorize the exact rules of any of these languages. You need to recognize a block 
of each one by its shape, the way you can tell a recipe from a shopping list without reading every word.
Figure 1.5B: Four short snippets, four different jobs. Learning to recognize the shape of each 
language helps even before you can understand every word.
Good practice: When Claude Code shows you a new file, glance at its extension first. 
.html, .css, .js, and .ts or .tsx tell you which of the four languages you are looking at 
before you read a single line, the same way a file’s icon tells you whether it is a photo or 
a document.

Chapter 1.5 Recognize the Pieces of Software 33
Packages, frameworks, and APIs
Three more terms come up constantly once a project grows beyond a single file:
• A package is a piece of code someone else has written that you add to your project instead of 
writing it yourself, such as a tool for formatting dates
• A framework is a larger, more opinionated collection of packages and rules that shapes how an 
entire project is organized, such as Expo, which you will use to build the mobile app in Book 3
• An API (application programming interface) is a defined way for one piece of software to ask 
another piece of software for something, such as your app asking a weather service for today’s 
forecast
You will not choose or configure most of these yourself. Claude Code selects and installs the ones a task 
needs, and later chapters teach you what to check before trusting one, especially a package or an API 
that reaches outside your own project.
Try it now
Look back at the page you built in Chapter 1.4 and name what you’re actually looking at:
1. Open the index.html file you built in Chapter 1.4 or ask Claude Code to show it to you in the chat.
2. Identify which of the four languages from this chapter the file uses.
3. Decide whether the file is mostly interface, logic, data, or a mix.
Check the result
 Can you name the four kinds of software pieces: interface, logic, data, and services?
 Can you match a file extension, such as .html or .css, to the language it usually contains?
 Can you explain, in your own words, what a package is?
 Can you explain the difference between a package and a framework?
You can now look at a project’s files and recognize interface, logic, data, and services, even before you 
can write any of them yourself. The next chapter puts that vocabulary to use on paper, turning a rough 
idea into a one-page brief Claude Code can act on.
Real-world example: A small-business owner building her first product page did not know 
CSS from JavaScript when she started. After a few chapters of seeing file extensions and 
Claude Code’s explanations side by side, she could tell at a glance whether a change she 
wanted, such as a new color, belonged in a CSS file or somewhere else entirely.
Watch out: Do not let unfamiliar words stop you from asking questions. “What does this 
package do, in everyday language?” is always a fair question to ask Claude Code, and a 
habit worth building before you rely on any package you do not understand.

Chapter 1.6 Turn an Idea into a Build Brief34
Chapter 1.6 Turn an Idea into a Build Brief
In this chapter, you will turn a rough idea into a short document called a build brief. A brief gives Claude 
Code a clear target, and it gives you a way to check, later, whether what got built actually matches what 
you wanted.
You need your notebook or note app, and the reflection notes from Chapter 1.1 if you kept them. Think 
of one small idea for a tool, website, or app as you read, real or imaginary. By the end of this chapter, 
you will have written a one-page brief you can hand to Claude Code, and you can reuse the same brief 
later when you build a real command-line tool near the end of Book 1.
Define the user and problem
Every brief starts with two questions: who is this for, and what problem does it solve for them? “A tool 
for renaming files” is a start, but “a tool that renames a folder of photos to include the date they were 
taken, for someone who imports hundreds of vacation photos and can never find a specific one later” 
gives Claude Code, and you, something more specific to aim for.
Write one or two sentences that name a specific person, even if that person is you, and a specific problem 
they have right now. Avoid describing the solution yet. Describe the problem first.
Build for yourself, not to sell
Claude Code can turn an idea into a working tool in under an hour. That speed is new but what hasn’t 
changed is what happens after the tool works: finding people who want it, explaining why they should 
trust it, and supporting them once they’re using it. Those jobs were hard before AI coding existed, and 
they’re still hard now.
This gap catches builders off guard. You finish a working app faster than you expected, and it’s tempting 
to picture it in an app store, earning a little money on the side. Then, you publish it, and almost nobody 
finds it. The app isn’t the problem. Getting noticed is a separate skill, one that has nothing to do with 
how the app was built.
The same pattern showed up every time a creative tool got dramatically easier to use: home recording 
software, budget photo and video editing, easy website builders. Each time, more people made things. 
This exact thing happened with music (thanks, GarageBand), graphic design, photography, and the 
original App Store boom. When the barrier to entry drops, the market gets flooded. It’s a tale as old as 
technology.
The bottleneck didn’t disappear. It moved from making something to getting anyone to notice it. Getting 
users for a new app has always been the hardest part, not the coding. While there’s a sea of “vibe-coded” 
slop, there’s still a massive difference between a weekend project and a secure, supported, production-
ready product. The cream, as they say, will still rise... if it has a good marketing budget.
This book teaches you to build. Marketing, pricing, supporting, and selling what you build is a different, 
much larger undertaking, one that needs skills Claude Code cannot help you write. So while you’re 
working through these chapters, aim your ideas at yourself, or at someone you know: a tool that solves 
a problem you actually have. 
While learning to build using Claude Code, I recommend that you just build for yourself, or a close 
friend or family member. The real win of AI coding is creating bespoke tools perfectly tailored to your 
own needs. For now, ditch the App Store dreams and enjoy your ad-free, personalized ecosystem.

Chapter 1.6 Turn an Idea into a Build Brief 35
Choose the smallest useful version
A common mistake is planning the finished, polished version of an idea before building anything at all. 
Instead, ask: what is the smallest version that would still be useful to the person you named?
For the photo-renaming example, the smallest useful version might rename files based on their date, 
and nothing else yet. Sorting into folders, handling duplicate names, and adding a settings screen can 
all wait. Write down the one or two things your first version must do, and set everything else aside for 
later. You are not abandoning those ideas. You are choosing what to build first.
Figure 1.6A: A brief narrows a big idea down to a small first version, without losing track of what 
comes later
Watch out: Look at the person you named in your brief’s user and problem section. If 
it’s “anyone who wants to...” or “small business owners who need...,” you’ve written a 
product for a market, not a tool for a person, and you’ll stumble upon the age-old business 
nightmare known as “marketing and distribution.” That’s a fair idea to have, but it’s a 
separate project with its own separate skills, not something to fold into your first brief. 
If a business idea excites you while you’re drafting a brief, write it down somewhere else, 
outside your brief file. Keep the brief itself aimed at the small, specific version you’ll 
actually build and use this week.
Watch out: A brief with ten “must have” features is not a brief for a first version. It is a 
wish list. If your smallest useful version has more than three or four items, look for the 
ones you could postpone without the result becoming useless.
Real-world example: A student wanted to build a study-timer tool but kept adding ideas: 
statistics, sounds, themes, and reminders. Writing a one-page brief forced a choice: 
the first version would only start a timer, count down, and alert her when it finished. 
Everything else became a clearly labeled non-goal, ready for a future version once the 
first one actually worked.

Chapter 1.6 Turn an Idea into a Build Brief36
Write acceptance criteria and non-goals
Acceptance criteria are specific, checkable statements that tell you whether the result actually works. 
“The tool renames files correctly” is vague. “Given a folder of .jpg files, the tool renames each one to 
YYYY-MM-DD-original-name.jpg based on the date it was taken” is more detailed and something you 
can actually test.
Non-goals are things you are deliberately not building yet, written down so you and Claude Code both 
remember they were a choice, not an oversight. Non-goals prevent a small project from quietly growing 
into a big one before you have proven the small version works. A lack of non-goals can lead to Claude 
going wild and creating a mess of functionality that you don’t want.
A one-page brief usually has four short parts: the user and problem, the smallest useful version, two 
or three acceptance criteria, and two or three non-goals:
Figure 1.6B: A one-page brief needs only four short sections to give Claude Code, and you, something 
clear to check against
Understand Markdown, the format behind BRIEF.md
When you save your brief as BRIEF.md, you are using a simple text format called Markdown. Markdown 
lets you add headings, bold words, and lists to a plain text file with ordinary keyboard characters, instead 
of clicking buttons in a word processor. The .md at the end of the file name tells VS Code, and most 
other programs, that the file uses Markdown.
Good practice: Write acceptance criteria you could hand to someone else and have them 
check your result without asking you what you meant. If a criterion needs you to explain 
it further, it is not specific enough yet.

Chapter 1.6 Turn an Idea into a Build Brief 37
Markdown was designed to stay readable even before it’s formatted. A line that starts with a pound sign 
becomes a heading. A line that starts with a dash becomes a list item. You don’t need special software 
to open or edit a Markdown file. Any plain text editor works. VS Code adds something more useful: a 
preview that shows how the formatting will look, covered later in this chapter.
Claude Code reads Markdown files easily, which is one reason briefs, notes, and instructions in this 
book are usually saved as .md files rather than as Word documents or plain .txt files.
Format text with Markdown syntax
A one-page brief needs only a handful of Markdown symbols. Learn these and you can format almost 
any file in this book:
Document 
element
Markdown syntax and when to use it
Headings Use a pound sign (#) at the start of a line for a heading. One pound sign makes the 
largest heading, usually the title of the document. Two pound signs (##) make a smaller 
heading, useful for the four sections of a brief: user and problem, smallest useful version, 
acceptance criteria, and non-goals. You can use up to six pound signs for heading levels 1 
to 6.
Emphasis Use a single asterisk around a word or phrase to make it italicized, written as *italic 
text*. Use two asterisks around a word or phrase to make it bold, written as **bold 
text**. Bold works well for a label you want to stand out, such as **Acceptance 
criteria**.
Bullets Use a dash and a space or an asterisk and a space at the start of a line for a bullet list item, 
such as one of your acceptance criteria:
- Renames each .jpg file to include the date it was taken
- Leaves the file extension unchanged
Numbered steps Use a number, a period, and a space for a numbered list when the order matters, such as 
steps someone should follow to test your tool.
1. First step.
2. Second step.
Vertical spacing Leave a blank line between a heading and the text that follows it, and between one 
paragraph and the next. Markdown uses blank lines to tell where one block of text ends 
and another begins. Without that blank line, a list or a paragraph may not display the 
way you expect.
Code Use a single backtick around a word or phrase to make it monospace, written as 
`monospace`. This is good for code fragments and filesystem names. For a block of code 
or terminal output, surround the block with triple-backticks with a language code to 
apply color syntax highlighting in preview:
```html
<title>This is the title of this webpage.</title>
```

Chapter 1.6 Turn an Idea into a Build Brief38
Tables Lay out data by defining vertical-bar-separated column values and three-dashed rows:
Fruit|Price
---|---
Apples|US$2.99
Bananas|US$3.99
Table 1.6A: Styling common document elements using Markdown syntax
Here’s a short brief written in Markdown, showing headings, bold text, and bullet lists together:
# Photo Renamer
## User and problem
Someone who imports **hundreds** of vacation photos and can never find
a specific one later.
## Smallest useful version
Rename each photo to include the date it was taken.
## Acceptance criteria
- Given a folder of `.jpg` files, renames each one to `YYYY-MM-DD-original-name.jpg` 
based on the date it was taken
- Leaves files that already match this pattern *unchanged*
## Non-goals
- Sorting photos into folders
- Handling file types other than `.jpg`
Create BRIEF.md in VS Code
You can create your brief directly in VS Code, the same editor you use to work with Claude Code:
1. In VS Code, open the Explorer panel on the left, showing the files in your project folder.
2. Right-click an empty area of the Explorer panel and choose New File.
3. Type BRIEF.md as the file name, including the .md ending, and press Enter.
4. Type your brief into the new file, using the headings, bold text, and bullet lists from the previous 
section.
5. Save the file with Ctrl+S on Windows or Cmd+S on a Mac.
Good practice: Keep a blank line above and below every heading and every list. This one 
habit prevents most Markdown formatting problems.

Chapter 1.6 Turn an Idea into a Build Brief 39
You should now see BRIEF.md listed in the Explorer panel, with your text saved inside it.
Preview your Markdown file in VS Code
Before you hand your brief to Claude Code, it helps to see how the formatting will actually look, not 
just the raw text with its pound signs and asterisks:
1. Open BRIEF.md in VS Code if it isn’t already open.
2. Click the preview icon in the top-right corner of the editor tab. It looks like a small page with a 
magnifying glass.
3. VS Code opens a second pane showing your brief with real headings, bold text, and bullet points, 
updated as you type in the file on the left.
Figure 1.6C: VS Code showing a preview of BRIEF.md
If you don’t see the preview icon, you can open the same view with Ctrl+Shift+V on Windows or 
Cmd+Shift+V on a Mac.
With Markdown syntax and a working preview, you can write a BRIEF.md that looks as clear to Claude 
Code as it does to you. The next section puts this into practice with your own idea.
Good practice: In VS Code, ensure that File | Auto Save is selected to automatically save 
changes to files.
Watch out: A missing blank line above a list is the most common reason a Markdown 
file doesn’t preview the way you expect. If a section looks wrong in the preview, check 
for a blank line between the heading and the list below it.

Chapter 1.7 Give Claude Instructions It Can Use, Then Plan Before It Edits40
Try it now
Turn one of your own ideas into a complete one-page brief:
1. Choose one small idea, real or imaginary, for a tool, website, or app.
2. Write one or two sentences naming the user and their problem.
3. Write one or two sentences describing the smallest useful version.
4. Write two or three acceptance criteria you could actually check.
5. Write two or three non-goals for this first version.
6. Save this as a file named BRIEF.md in a project folder, or keep it in your notes for now.
Check the result
 Does your brief name a specific user and a specific problem, not just a feature?
 Could someone else check your acceptance criteria without asking what you meant?
 Have you written down at least two things you are deliberately not building yet?
 Would you feel comfortable handing this brief to Claude Code as a starting point?
With a brief written, you have a clear target and a way to check the result against it later. The next 
chapter sharpens how you actually ask for that result, turning a rough request into a prompt with the 
context, task, constraints, and checks Claude Code needs.
Chapter 1.7 Give Claude Instructions It Can Use, Then Plan 
Before It Edits
In this chapter, you will learn a simple structure for writing prompts, so your requests to Claude Code 
are easier to act on and easier to check. You will also practice asking Claude Code to inspect a project 
and propose a plan before it changes anything, splitting a larger task into small, safe steps you can 
review before a single file changes.
You do not need a project open for the first half of this chapter, though it helps to have one nearby to 
try these prompts for real. For the second half, you need a project folder open, ideally one with a few 
files in it already, such as the one from Chapter 1.4. By the end of this chapter, you should be able to 
spot the difference between a weak prompt and a strong one, and feel comfortable asking for a plan 
first on any task that touches more than one small file.
What to ask next: Once you have a draft brief, ask Claude Code to pressure-test it before 
you build anything:
Read this brief and tell me if any part is vague, missing, or likely to 
cause confusion once I ask you to build it.
Learn more online: Writing good acceptance criteria is a skill borrowed from professional 
software teams. If you want to go deeper than this chapter covers, search for “user story 
acceptance criteria” from a reputable software development source for further examples. 
For example, What is acceptance criteria? Examples and best practices (Atlassian): https://
www.atlassian.com/work-management/project-management/acceptance-criteria.

Chapter 1.7 Give Claude Instructions It Can Use, Then Plan Before It Edits 41
Supply context, task, constraints, and checks
A prompt that gets a useful result usually has four parts, even when they are only a sentence each:
• Context: What Claude Code needs to know before it starts, such as which file or folder you mean, 
or what already exists.
• Task: Exactly what you want done, in specific, concrete terms.
• Constraints: What to avoid or keep unchanged, such as “don’t add any new packages” or “keep 
the existing colors.”
• Checks: How you or Claude Code will know the result is right, such as “the page should still open 
without errors.”
You do not need to label these four parts every time you write a prompt. Once you know they exist, 
you will naturally include them, the same way a clear email covers who, what, and by when without 
formal headings.
Figure 1.7A: A strong prompt specifies its context, task, constraints, and checks, even in a single 
sentence
Ask for explanations at your level
Claude Code adjusts how it explains things when you tell it what you already know. If a reply uses a 
term you do not recognize, say so instead of guessing or skipping past it.
Try phrases such as “explain that in plain language, I haven’t used this term before,” or “I understand 
HTML but not JavaScript yet, can you explain this part with that in mind.” Asking this way is not a sign 
you are behind. It is how you keep control of a project you are directing, rather than just approving 
whatever appears.
Watch out: Packing several unrelated changes into one prompt, such as a new color 
scheme, a new feature, and a bug fix all at once, makes it hard to review the result and 
hard to undo just one part if something goes wrong. Keep requests focused on one 
outcome at a time.