// input: head = [[7,null],[13,0],[11,4],[10,2],[1,0]]
// input: head = [[3,null],[3,0],[3,null]]
// expected: [[7,null],[13,0],[11,4],[10,2],[1,0]]
// expected: [[3,null],[3,0],[3,null]]
class Solution {
public:
    Node* copyRandomList(Node* head) {
        unordered_map<Node*, Node*> copy;
        for (Node* cur = head; cur; cur = cur->next) copy[cur] = new Node(cur->val);
        for (Node* cur = head; cur; cur = cur->next) {
            copy[cur]->next = copy[cur->next];
            copy[cur]->random = copy[cur->random];
        }
        return copy[head];
    }
};
