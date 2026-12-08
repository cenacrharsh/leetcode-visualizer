// input: nums = [2,7,11,15], target = 9
// input: nums = [3,2,4], target = 6
// input: nums = [3,3], target = 6
// expected: [0,1]
// expected: [1,2]
// expected: [0,1]
class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        unordered_map<int, int> seen;  // value -> index
        for (int i = 0; i < nums.size(); i++) {
            int need = target - nums[i];
            if (seen.count(need)) return {seen[need], i};
            seen[nums[i]] = i;
        }
        return {};
    }
};
