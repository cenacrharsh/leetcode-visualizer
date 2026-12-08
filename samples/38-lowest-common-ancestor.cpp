// input: root = [3,5,1,6,2,0,8,null,null,7,4], p = 5, q = 1
// input: root = [3,5,1,6,2,0,8,null,null,7,4], p = 5, q = 4
// expected: 3
// expected: 5
class Solution {
public:
    TreeNode* lowestCommonAncestor(TreeNode* root, TreeNode* p, TreeNode* q) {
        if (!root || root == p || root == q) return root;
        TreeNode* left = lowestCommonAncestor(root->left, p, q);
        TreeNode* right = lowestCommonAncestor(root->right, p, q);
        if (left && right) return root;
        return left ? left : right;
    }
};
