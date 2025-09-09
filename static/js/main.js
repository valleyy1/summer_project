document.addEventListener('DOMContentLoaded', () => {
    // Establish a WebSocket connection
    const socket = io();

    // State to track who we are chatting with
    let chatTarget = 'public'; // 'public' or a username

    // Store for message histories: { 'public': [li, li], 'username': [li, li] }
    const messageStore = { 'public': { messages: [], members: [] } };

    // DOM Elements
    const quitGroupBtn = document.getElementById('quit-group-btn');

    // --- Event Listeners from Server ---

    // Fired upon successful connection
    socket.on('connect', () => {
        console.log('Connected to server!');
        // Tell the server we want to join the chat room
        socket.emit('join', {});
    });

    // Fired when a status message is received (e.g., user join/leave)
    socket.on('status', (data) => {
        addMessage(data.msg, null, true, 'public');
    });

    // Fired when a new chat message is received
    socket.on('new_message', (data) => {
        addMessage(data.msg, data.user, false, 'public');
    });

    // Fired when a private message is received
    socket.on('private_message', (data) => {
        addPrivateMessage(data.msg, data.sender, data.recipient, false);
    });

    // Fired when a group message is received
    socket.on('group_message', (data) => {
        addGroupMessage(data.msg, data.sender, data.group_name);
    });

    // Fired when this client is added to a new group
    socket.on('group_created', (data) => {
        addGroupToList(data.group_name, data.members);
    });

    // Fired when connecting, to join existing groups
    socket.on('group_joined', (data) => {
        addGroupToList(data.group_name, data.members);
        // If this is the first time we hear about the group, store its members
        if (messageStore[data.group_name]) messageStore[data.group_name].members = data.members;
    });

    // Fired when a group's membership is updated (e.g., someone leaves)
    socket.on('group_updated', (data) => {
        console.log(`Group ${data.group_name} was updated.`);
        if (messageStore[data.group_name]) {
            messageStore[data.group_name].members = data.members;
            // If we are currently viewing this group, refresh the member list
            if (chatTarget === data.group_name) {
                updateGroupMemberList(data.group_name);
            }
        }
    });

    // Fired when the user list is updated
    socket.on('update_user_list', (data) => {
        const userList = document.getElementById('user-list');
        userList.innerHTML = ''; // Clear the current list

        // Add the public chat option
        const publicLi = document.createElement('li');
        publicLi.textContent = 'Public Chat';
        publicLi.classList.add('public-chat');
        publicLi.dataset.username = 'public';
        if (chatTarget === 'public') {
            publicLi.classList.add('active');
        }
        publicLi.addEventListener('click', () => selectChatTarget('public'));
        userList.appendChild(publicLi);

        // Add each online user
        data.users.forEach(user => {
            if (user === currentUsername) return; // Don't list ourselves

            // Initialize message store for new users
            if (!messageStore[user]) {
                messageStore[user] = { messages: [], members: [] };
            }

            const li = document.createElement('li');
            li.textContent = user;
            li.dataset.username = user;
            if (chatTarget === user) {
                li.classList.add('active');
            }
            li.addEventListener('click', () => selectChatTarget(user));
            userList.appendChild(li);
        });
    });

    // --- Helper function to add messages to the UI ---

    function addMessage(message, user, isStatus = false, target) {
        const messages = document.getElementById('messages');
        const li = document.createElement('li');

        if (isStatus) {
            li.classList.add('status');
            li.textContent = message;
        } else {
            // Differentiate between the current user's messages and others'
            if (user === currentUsername) {
                li.classList.add('my-message');
            } else {
                li.classList.add('other-message');
            }
            li.innerHTML = `<strong>${user}:</strong> ${message}`;
        }

        // Store the message element
        messageStore[target].messages.push(li);

        // If the user is currently viewing this chat, append the message
        if (chatTarget === target) {
            messages.appendChild(li);
            scrollToBottom();
        }
    }

    function addPrivateMessage(message, sender, recipient, isStatus = false) {
        const messages = document.getElementById('messages');
        const li = document.createElement('li');

        // The other person in the chat determines the conversation "key"
        const target = (sender === currentUsername) ? recipient : sender;

        li.classList.add('private-message');

        // Determine if it's a "To" or "From" message
        if (sender === currentUsername) {
            li.classList.add('my-message');
            li.innerHTML = `<strong>To ${recipient}:</strong> ${message}`;
        } else {
            li.classList.add('other-message');
            li.innerHTML = `<strong>From ${sender}:</strong> ${message}`;
        }

        // Store the message element
        messageStore[target].messages.push(li);

        // If the user is currently viewing this chat, append the message
        if (chatTarget === target) {
            messages.appendChild(li);
            scrollToBottom();
        }
    }

    function addGroupMessage(message, sender, groupName) {
        const messages = document.getElementById('messages');
        const li = document.createElement('li');
        
        if (sender === 'System') {
            li.classList.add('status');
            li.textContent = message;
        } else {
            if (sender === currentUsername) {
                li.classList.add('my-message');
                li.innerHTML = `<strong>You:</strong> ${message}`;
            } else {
                li.classList.add('other-message');
                li.innerHTML = `<strong>${sender}:</strong> ${message}`;
            }
        }
        messageStore[groupName].messages.push(li);

        if (chatTarget === groupName) {
            messages.appendChild(li);
            scrollToBottom();
        }
    }

    // --- Global function to send a message ---

    window.sendMessage = function(event) {
        event.preventDefault();
        const messageInput = document.getElementById('message_input');
        const message = messageInput.value.trim();

        if (message) {
            if (chatTarget === 'public') {
                // Emit the public 'send_message' event
                socket.emit('send_message', { 'message': message, 'is_file': false });
            } else if (messageStore[chatTarget]) { // It's a known user or group
                // Check if it's a private or group chat
                const isGroup = document.querySelector(`li[data-username="${chatTarget}"]`).classList.contains('group-chat');
                const eventName = isGroup ? 'send_group_message' : 'send_private_message';
                let payload = { 'message': message, 'is_file': false };
                if (isGroup) {
                    payload.group_name = chatTarget;
                } else {
                    payload.recipient = chatTarget;
                }
                socket.emit(eventName, payload);
            } else {
                console.error("Unknown chat target:", chatTarget);
            }
            messageInput.value = ''; // Clear the input field
            messageInput.focus();
        }
    }

    // --- File Sending Logic ---
    const fileInputBtn = document.getElementById('file_input_btn');
    const fileInput = document.getElementById('file_input');

    fileInputBtn.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (event) => {
        const file = event.target.files[0];
        if (!file) return;

        const isGroup = chatTarget !== 'public' && document.querySelector(`li[data-username="${chatTarget}"]`).classList.contains('group-chat');
        const eventName = (chatTarget === 'public') ? 'send_message' 
                        : (isGroup ? 'send_group_message' : 'send_private_message');

        let payload = {
            'message': file, // The file content itself
            'filename': file.name,
            'is_file': true
        };

        if (isGroup) payload.group_name = chatTarget;
        if (!isGroup && chatTarget !== 'public') payload.recipient = chatTarget;

        socket.emit(eventName, payload);
        fileInput.value = ''; // Reset file input
    });

    // --- Function to handle changing chat target ---
    function selectChatTarget(username) {
        chatTarget = username;
        const messageInput = document.getElementById('message_input');
        const messages = document.getElementById('messages');
        const chatHeader = document.getElementById('chat-with-header');
        const groupInfoSidebar = document.querySelector('.group-info-sidebar');

        // Update active state in the user list
        document.querySelectorAll('#user-list li').forEach(item => {
            item.classList.toggle('active', item.dataset.username === username);
        });

        // Hide group-specific UI by default
        groupInfoSidebar.style.display = 'none';
        quitGroupBtn.style.display = 'none';

        // Update placeholder text and chat header
        if (username === 'public') {
            messageInput.placeholder = 'Type a public message...';
            chatHeader.textContent = 'Public Chat';
        } else if (document.querySelector(`li[data-username="${username}"]`).classList.contains('group-chat')) {
            messageInput.placeholder = `Message #${username}...`;
            chatHeader.textContent = `Group: ${username}`;
            groupInfoSidebar.style.display = 'block';
            quitGroupBtn.style.display = 'block';
            updateGroupMemberList(username);
        } else {
            messageInput.placeholder = `Message ${username}...`;
            chatHeader.textContent = `Chat with ${username}`;
        }

        // Clear current messages and render the selected chat's history
        messages.innerHTML = '';
        if (messageStore[username] && messageStore[username].messages) {
            messageStore[username].messages.forEach(msgLi => {
                messages.appendChild(msgLi);
            });
        }
        scrollToBottom();
    }

    function scrollToBottom() {
        const chatContainer = document.querySelector('.chat-container');
        chatContainer.scrollTop = chatContainer.scrollHeight;
    }

    function addGroupToList(groupName, members) {
        if (messageStore[groupName]) return; // Already exists

        messageStore[groupName] = { messages: [], members: members };
        const userList = document.getElementById('user-list');
        const li = document.createElement('li');
        li.textContent = `# ${groupName}`;
        li.dataset.username = groupName;
        li.classList.add('group-chat');
        li.addEventListener('click', () => selectChatTarget(groupName));
        userList.appendChild(li);
    }

    function updateGroupMemberList(groupName) {
        const memberList = document.getElementById('group-member-list');
        memberList.innerHTML = '';
        const members = messageStore[groupName]?.members || [];
        
        members.forEach(member => {
            const li = document.createElement('li');
            if (member === currentUsername) {
                li.innerHTML = `<strong>${member} (You)</strong>`;
            } else {
                li.textContent = member;
                li.onclick = () => {
                    // Check if user exists in the main list before switching
                    if (document.querySelector(`#user-list li[data-username="${member}"]`)) {
                        selectChatTarget(member);
                    }
                };
            }
            memberList.appendChild(li);
        });
    }

    // --- Modal Logic ---
    const modal = document.getElementById('create-group-modal');
    const btn = document.getElementById('create-group-btn');
    const span = document.getElementsByClassName('close-button')[0];
    const submitGroupBtn = document.getElementById('submit-create-group');
    const groupMemberSearchInput = document.getElementById('group-member-search-input');

    btn.onclick = function() {
        // Populate member list
        const membersSelect = document.getElementById('group-members-select');
        membersSelect.innerHTML = '';
        document.querySelectorAll('#user-list li:not(.public-chat):not(.group-chat)').forEach(userLi => {
            const username = userLi.dataset.username;
            const label = document.createElement('label');
            label.style.display = 'block';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = username;
            label.appendChild(checkbox);
            label.append(` ${username}`);
            membersSelect.appendChild(label);
        });
        groupMemberSearchInput.value = ''; // Clear search on open
        modal.style.display = "block";
    }

    span.onclick = function() {
        modal.style.display = "none";
    }

    window.onclick = function(event) {
        if (event.target == modal) {
            modal.style.display = "none";
        }
    }

    submitGroupBtn.onclick = function() {
        const groupNameInput = document.getElementById('group-name-input');
        const groupName = groupNameInput.value.trim();
        const selectedMembers = [];
        document.querySelectorAll('#group-members-select input:checked').forEach(checkbox => {
            selectedMembers.push(checkbox.value);
        });

        if (groupName && selectedMembers.length > 0) {
            socket.emit('create_group', { 'group_name': groupName, 'members': selectedMembers });
            modal.style.display = "none";
            groupNameInput.value = '';
        }
    }

    groupMemberSearchInput.addEventListener('keyup', () => {
        const searchTerm = groupMemberSearchInput.value.toLowerCase();
        document.querySelectorAll('#group-members-select label').forEach(label => {
            const username = label.textContent.trim().toLowerCase();
            // Show or hide the label based on the search term
            label.style.display = username.includes(searchTerm) ? 'block' : 'none';
        });
    });

    // --- User Search Logic ---
    const userSearchInput = document.getElementById('user-search-input');
    userSearchInput.addEventListener('keyup', () => {
        const searchTerm = userSearchInput.value.toLowerCase();
        document.querySelectorAll('#user-list li').forEach(li => {
            const username = li.textContent.toLowerCase();
            // Show or hide the list item based on the search term
            // We always keep the "Public Chat" item visible
            li.style.display = (username.includes(searchTerm) || li.classList.contains('public-chat')) ? '' : 'none';
        });
    });

    // --- Quit Group Logic ---
    quitGroupBtn.addEventListener('click', () => {
        if (chatTarget !== 'public' && confirm(`Are you sure you want to quit the group "${chatTarget}"?`)) {
            socket.emit('quit_group', { 'group_name': chatTarget });
            // Remove from UI immediately
            document.querySelector(`#user-list li[data-username="${chatTarget}"]`).remove();
            delete messageStore[chatTarget];
            // Switch back to public chat
            selectChatTarget('public');
        }
    });
});