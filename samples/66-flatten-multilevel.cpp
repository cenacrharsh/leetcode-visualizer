// input: head = [1,2,3,4,5,6,null,null,null,7,8,9,10,null,null,11,12]
// input: head = [1,2,null,3]
// expected: [1,2,3,7,8,11,12,9,10,4,5,6]
// expected: [1,3,2]
class Solution {
public:
    Node* flatten(Node* head) {
        for (Node* cur = head; cur; cur = cur->next) {
            if (!cur->child) continue;
            Node* tail = cur->child;
            while (tail->next) tail = tail->next;
            tail->next = cur->next;
            if (cur->next) cur->next->prev = tail;
            cur->next = cur->child;
            cur->child->prev = cur;
            cur->child = nullptr;
        }
        return head;
    }
};
